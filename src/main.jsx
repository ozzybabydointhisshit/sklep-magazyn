import React, { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { supabase, configured } from './supabase'
import { Package, Search, ShieldCheck, Plus, Minus, History, LogOut, LogIn, X, Pencil, Trash2, ImagePlus, Save, ArrowUpRight, ArrowDownRight, Check, Menu, RotateCcw, ShoppingBasket, ClipboardList, Truck, Copy } from 'lucide-react'
import './style.css'

const money = v => v == null ? 'Cena na zapytanie' : Number(v).toLocaleString('pl-PL',{style:'currency',currency:'PLN'})
const dateTime = v => new Date(v).toLocaleString('pl-PL',{dateStyle:'medium',timeStyle:'short'})
const normalizeFlavorName = value => String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()
const parseDeliveryLines = raw => {
  const entries = new Map()
  const invalid = []
  String(raw||'').split(/\r?\n/).forEach((line,index)=>{
    const trimmed=line.trim()
    if(!trimmed)return
    const match=trimmed.match(/^(.+?)\s*(?:x|×|\*)\s*(\d+)\s*$/i)
    if(!match){invalid.push({line:index+1,text:trimmed});return}
    const name=match[1].trim()
    const quantity=Number(match[2])
    if(!name||name.length>150||!Number.isSafeInteger(quantity)||quantity<1||quantity>1000000){invalid.push({line:index+1,text:trimmed});return}
    const key=normalizeFlavorName(name)
    const previous=entries.get(key)
    if(previous)previous.quantity+=quantity
    else entries.set(key,{name,quantity})
  })
  return {items:[...entries.values()],invalid}
}
// Jedna karta na administratora i dzień; każda operacja zachowuje osobny wpis.
const dateKey = timestamp => new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(timestamp))
// Starsze wpisy nie mają snapshotów. Odwracamy znane ruchy od dzisiejszych stanów;
 // usunięte produkty i zmiany typu bez audytu nie są odtwarzalne — oznaczamy wynik jako przybliżony.
const rebuildHistoricalTotals = (entries,products) => {
  const quantities=new Map(products.map(p=>[p.id,Number(p.quantity)||0]))
  const types=new Map(products.map(p=>[p.id,p.product_type]))
  const ordered=[...entries].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)||(Number(b.id)||0)-(Number(a.id)||0))
  return ordered.map(entry=>{
    const totals={BB:0,LQ:0,Twins:0}
    for(const [id,qty] of quantities){const type=types.get(id);if(Object.prototype.hasOwnProperty.call(totals,type))totals[type]+=qty}
    const annotated={
      ...entry,
      ...(entry.total_bb_after==null?{reconstructed_bb:Math.max(0,totals.BB)}:{}),
      ...(entry.total_lq_after==null?{reconstructed_lq:Math.max(0,totals.LQ)}:{}),
      ...(entry.total_twins_after==null?{reconstructed_twins:Math.max(0,totals.Twins)}:{})
    }
    // Realizacja zamówienia jest wyłącznie potwierdzeniem — odliczenie nastąpiło przy złożeniu.
    if(entry.event_type!=='fulfilled_order'&&quantities.has(entry.product_id)){
      quantities.set(entry.product_id,quantities.get(entry.product_id)-Number(entry.change_amount||0))
    }
    return annotated
  })
}
const HistoryTotals = ({entry}) => {
  const isCompletion=entry.event_type==='fulfilled_order'
  const totals=[
    {label:'BB',value:entry.total_bb_after??entry.reconstructed_bb,exact:entry.total_bb_after!=null,className:'total-bb'},
    {label:'LQ',value:entry.total_lq_after??entry.reconstructed_lq,exact:entry.total_lq_after!=null,className:'total-lq'},
    {label:'Twins',value:entry.total_twins_after??entry.reconstructed_twins,exact:entry.total_twins_after!=null,className:'total-twins'}
  ]
  const allExact=totals.every(item=>item.exact)
  const hasValues=totals.some(item=>item.value!=null)
  return <div className="history-stock-totals"><span>{isCompletion?(allExact?'Stan BB/LQ/Twins bez zmiany przy realizacji:':'Stan BB/LQ/Twins w chwili realizacji — bez dodatkowego odliczenia (część szacunkowa):'):(allExact?'Stan całego magazynu po operacji:':'Stan magazynu po operacji (część sum szacunkowa):')}</span>{!hasValues?<small>Brak danych do odtworzenia</small>:<>{totals.map(total=><b key={total.label} className={total.className}>{total.label}: {total.value??'—'} szt.</b>)}{!allExact&&<small>Szacunkowo — może pomijać produkty usunięte z katalogu lub brakujące snapshoty.</small>}</>}</div>
}
const groupHistory = entries => {
  const groups = new Map()
  for (const entry of entries) {
    const day = dateKey(entry.created_at)
    const actor = entry.actor_id || entry.actor_name
    const key = JSON.stringify([day,actor])
    if (!groups.has(key)) groups.set(key,{key,day,actor:entry.actor_name,items:[]})
    groups.get(key).items.push(entry)
  }
  return [...groups.values()].sort((a,b)=>new Date(b.items[0].created_at)-new Date(a.items[0].created_at))
}

const DAWID_ID = 'e6332f8a-c932-405c-8a05-367e1c38daf7'
const emptyForm = {name:'',description:'',price:'',quantity:'0',image_url:'',product_type:'LQ'}
function App(){
  const [products,setProducts]=useState([]), [settings,setSettings]=useState({store_name:'STOCKROOM',price_list:'Sprawdź dostępne produkty poniżej.'})
  const [session,setSession]=useState(null), [admin,setAdmin]=useState(null), [history,setHistory]=useState([])
  const [view,setView]=useState('catalog'),[query,setQuery]=useState(''),[availability,setAvailability]=useState('all'),[typeFilter,setTypeFilter]=useState('all')
  const [loginOpen,setLoginOpen]=useState(false),[email,setEmail]=useState(''),[password,setPassword]=useState('')
  const [editor,setEditor]=useState(null),[form,setForm]=useState(emptyForm),[file,setFile]=useState(null),[newFromDelivery,setNewFromDelivery]=useState(false)
  const [notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[settingsEdit,setSettingsEdit]=useState(false),[newSettings,setNewSettings]=useState(settings)
  const [mobileMenu,setMobileMenu]=useState(false)
  const [inventoryLayout,setInventoryLayout]=useState('list')
  const isAdmin=Boolean(admin && session)
  const isDawid=Boolean(isAdmin && session?.user?.id===DAWID_ID)
  const [basket,setBasket]=useState({})
  const [orders,setOrders]=useState([]), [orderNote,setOrderNote]=useState('')
  const [deliveryAmounts,setDeliveryAmounts]=useState({}),[deliveryNote,setDeliveryNote]=useState(''),[deliveryLog,setDeliveryLog]=useState([])
  const [bulkDeliveryText,setBulkDeliveryText]=useState(''),[bulkDeliveryCategory,setBulkDeliveryCategory]=useState('LQ'),[bulkDeliveryNote,setBulkDeliveryNote]=useState(''),[bulkDeliveryChoices,setBulkDeliveryChoices]=useState({})
  const stockGroups=useMemo(()=>{
    const sorted=items=>items.filter(p=>p.quantity>0).sort((a,b)=>a.name.localeCompare(b.name,'pl'))
    return {
      BB:sorted(products.filter(p=>p.product_type==='BB')),
      LQ:sorted(products.filter(p=>p.product_type==='LQ')),
      Twins:sorted(products.filter(p=>p.product_type==='Twins')),
      UNASSIGNED:sorted(products.filter(p=>p.product_type!=='BB'&&p.product_type!=='LQ'&&p.product_type!=='Twins'))
    }
  },[products])
  const stockTextByType=useMemo(()=>({
    BB:stockGroups.BB.map(p=>p.name+' x'+p.quantity).join('\n'),
    LQ:stockGroups.LQ.map(p=>p.name+' x'+p.quantity).join('\n'),
    Twins:stockGroups.Twins.map(p=>p.name+' x'+p.quantity).join('\n'),
    UNASSIGNED:stockGroups.UNASSIGNED.map(p=>p.name+' x'+p.quantity).join('\n')
  }),[stockGroups])
  const stockText=useMemo(()=>{
    const hasStock=Object.values(stockGroups).some(group=>group.length>0)
    if(!hasStock)return ''
    const sections=[
      ['BB',stockTextByType.BB],
      ['LQ',stockTextByType.LQ],
      ['Twins',stockTextByType.Twins],
      ...(stockTextByType.UNASSIGNED?[['Bez oznaczenia',stockTextByType.UNASSIGNED]]:[])
    ]
    return sections.map(([label,text])=>label+'\n'+(text||'Brak produktów na stanie')).join('\n\n')
  },[stockGroups,stockTextByType])
  const combinedHistory=useMemo(()=>{
    const fulfilled=orders.filter(o=>o.status==='zrealizowane'&&o.completed_at).map(o=>({
      id:'fulfilled-order-'+o.id,
      event_type:'fulfilled_order',
      actor_id:DAWID_ID,
      actor_name:'Dawid',
      created_at:o.completed_at,
      order_id:o.id,
      order_author:o.created_by_name,
      order_items:o.admin_order_items||[],
      order_note:o.note,
      total_bb_after:o.total_bb_at_completion,
      total_lq_after:o.total_lq_at_completion,
      total_twins_after:o.total_twins_at_completion
    }))
    return [...history,...fulfilled].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at))
  },[history,orders])
  const restoredHistory=useMemo(()=>rebuildHistoricalTotals(combinedHistory,products),[combinedHistory,products])
  const groupedHistory=useMemo(()=>groupHistory(restoredHistory),[restoredHistory])
  const notify=(message)=>{setNotice(message);setTimeout(()=>setNotice(''),4500)}
  async function loadPublic(){ if(!supabase)return; const [a,b]=await Promise.all([supabase.from('products').select('*').order('created_at',{ascending:false}),supabase.from('site_settings').select('*').eq('id',1).single()]); if(a.error)notify(a.error.message);else setProducts(a.data||[]);if(b.data){setSettings(b.data);setNewSettings(b.data)} }
  async function loadDeliveries(){
    if(!supabase)return
    const {data,error}=await supabase.from('stock_deliveries').select('id,created_at,note,stock_delivery_items(product_name,quantity)').order('created_at',{ascending:false}).limit(15)
    if(!error)setDeliveryLog(data||[])
  }
  async function submitDelivery(){
    if(!isDawid||busy)return
    const invalid=Object.values(deliveryAmounts).some(v=>v!==''&&(!Number.isInteger(Number(v))||Number(v)<0))
    if(invalid)return notify('Ilości muszą być całkowitymi liczbami nieujemnymi')
    const items=products.map(p=>({product_id:p.id,quantity:Number(deliveryAmounts[p.id]||0)})).filter(x=>x.quantity>0)
    if(!items.length)return notify('Wpisz ilość przy co najmniej jednym smaku')
    if(!window.confirm('Zapisać nową dostawę? Stany magazynu zostaną zwiększone.'))return
    setBusy(true)
    try{
      const {error}=await supabase.rpc('receive_stock_delivery',{p_items:items,p_note:deliveryNote})
      if(error)throw error
      setDeliveryAmounts({});setDeliveryNote('')
      await Promise.all([loadPublic(),loadHistory(),loadDeliveries()])
      notify('Nowa dostawa zapisana')
    }catch(error){notify('Nie udało się zapisać dostawy: '+error.message)}
    finally{setBusy(false)}
  }
  async function submitBulkDelivery(){
    if(!isDawid||busy)return
    const {items,invalid}=bulkDeliveryPreview
    if(invalid.length)return notify('Popraw nieprawidłowe linie: '+invalid.map(x=>x.line).join(', '))
    if(!items.length)return notify('Wklej listę w formacie: Nazwa smaku x10')
    const ambiguous=items.filter(item=>item.matches.length>1&&!item.selectedMatch)
    if(ambiguous.length)return notify('Wybierz kategorię dla: '+ambiguous.map(x=>x.name).join(', '))
    const total=items.reduce((sum,item)=>sum+item.quantity,0)
    const newCount=items.filter(item=>item.matches.length===0).length
    const summary=items.map(item=>item.name+' ×'+item.quantity+(item.selectedMatch?' ('+item.selectedMatch.product_type+')':' (nowy smak: '+bulkDeliveryCategory+')')).join('\n')
    if(!window.confirm('Przyjąć dostawę?\n\n'+summary+'\n\nŁącznie: '+total+' szt. w '+items.length+' pozycjach.'))return
    setBusy(true)
    try{
      const payload=items.map(item=>({name:item.name,quantity:item.quantity,...(item.selectedMatch?{product_id:item.selectedMatch.id}:{})}))
      const {error}=await supabase.rpc('receive_stock_delivery_bulk',{
        p_items:payload,
        p_new_product_type:bulkDeliveryCategory,
        p_note:bulkDeliveryNote.trim()||'Dostawa z wklejonej listy'
      })
      if(error)throw error
      setBulkDeliveryText('')
      setBulkDeliveryChoices({})
      setBulkDeliveryNote('')
      await Promise.all([loadPublic(),loadHistory(),loadDeliveries()])
      notify('Dostawa przyjęta: '+items.length+' pozycji, '+total+' szt. Dodano '+newCount+' nowych smaków.')
    }catch(error){notify('Nie udało się przyjąć dostawy: '+error.message)}
    finally{setBusy(false)}
  }
  const copyStock=async ()=>{
    const text=stockText
    if(!text)return notify('Brak dostępnych smaków do skopiowania')
    try{await navigator.clipboard.writeText(text);notify('Skopiowano aktualny stan magazynu BB + LQ + Twins')}
    catch{notify('Przeglądarka zablokowała kopiowanie — zaznacz tekst z list poniżej')}
  }
  const copyStockType=async type=>{
    const text=stockTextByType[type]
    const label=type==='UNASSIGNED'?'produktów bez oznaczenia':type
    if(!text)return notify('Brak produktów '+label+' na stanie')
    try{await navigator.clipboard.writeText(text);notify('Skopiowano stan: '+label)}
    catch{notify('Przeglądarka zablokowała kopiowanie — zaznacz tekst z listy')}
  }
  const stockBreakdownPanel=<div className="stock-type-grid">
    {['BB','LQ','Twins'].map(type=><section className={'stock-type-card stock-type-'+type.toLowerCase()} key={type}>
      <div className="stock-type-card-head"><div><h3>{type}</h3><span>{stockGroups[type].reduce((total,p)=>total+Number(p.quantity||0),0)} szt. · {stockGroups[type].length} produktów</span></div><button type="button" className="outline-btn" onClick={()=>copyStockType(type)} disabled={!stockTextByType[type]}><Copy size={15}/> Kopiuj {type}</button></div>
      <textarea className="delivery-copy-text" aria-label={'Stan magazynu '+type} readOnly rows={Math.min(10,Math.max(3,stockGroups[type].length))} value={stockTextByType[type]||'Brak produktów na stanie'}/>
    </section>)}
    {stockGroups.UNASSIGNED.length>0&&<section className="stock-type-card stock-type-unassigned">
      <div className="stock-type-card-head"><div><h3>Bez oznaczenia</h3><span>{stockGroups.UNASSIGNED.reduce((total,p)=>total+Number(p.quantity||0),0)} szt. · {stockGroups.UNASSIGNED.length} produktów</span></div><button type="button" className="outline-btn" onClick={()=>copyStockType('UNASSIGNED')}><Copy size={15}/> Kopiuj</button></div>
      <textarea className="delivery-copy-text" aria-label="Stan produktów bez oznaczenia" readOnly rows={Math.min(10,Math.max(3,stockGroups.UNASSIGNED.length))} value={stockTextByType.UNASSIGNED}/>
    </section>}
  </div>
  async function loadHistory(){if(!supabase)return; const {data,error}=await supabase.from('stock_history').select('*').order('created_at',{ascending:false}).limit(300);if(!error)setHistory(data||[])}
  async function loadOrders(){
    if(!supabase)return
    const {data,error}=await supabase.from('admin_orders').select('id,created_by_name,status,note,created_at,completed_at,total_bb_at_completion,total_lq_at_completion,total_twins_at_completion,admin_order_items(product_name,quantity,unit_price)').order('created_at',{ascending:false}).limit(300)
    if(error)notify('Nie udało się pobrać zamówień: '+error.message)
    else setOrders(data||[])
  }
  async function completeOrder(id){
    if(!isDawid||busy)return
    if(!window.confirm(`Oznaczyć zamówienie #${id} jako zrealizowane?`))return
    setBusy(true)
    const {error}=await supabase.rpc('complete_admin_order',{p_order_id:id})
    if(error)notify(error.message)
    else{await loadOrders();notify(`Zamówienie #${id} zrealizowane`)}
    setBusy(false)
  }
  async function resolveAdmin(s){if(!s){setAdmin(null);setOrders([]);setHistory([]);setView('catalog');return}const {data}=await supabase.from('admins').select('display_name').eq('user_id',s.user.id).maybeSingle();setAdmin(data||null);if(data){loadHistory();loadOrders();loadDeliveries()}}
  useEffect(()=>{if(!supabase)return;loadPublic();loadDeliveries();supabase.auth.getSession().then(({data})=>{setSession(data.session);resolveAdmin(data.session)}); const {data:{subscription}}=supabase.auth.onAuthStateChange((_e,s)=>{setSession(s);setTimeout(()=>resolveAdmin(s),0)});return ()=>subscription.unsubscribe()},[])
  useEffect(()=>{if(!supabase)return; const channel=supabase.channel('public-product-changes').on('postgres_changes',{event:'*',schema:'public',table:'products'},loadPublic).on('postgres_changes',{event:'*',schema:'public',table:'site_settings'},loadPublic).subscribe();return ()=>supabase.removeChannel(channel)},[])
  const filtered=useMemo(()=>products.filter(p=>(typeFilter==='all'||p.product_type===typeFilter)).sort((a,b)=>Number(b.quantity>0)-Number(a.quantity>0)),[products,typeFilter])
  const bulkDeliveryPreview=useMemo(()=>{
    const parsed=parseDeliveryLines(bulkDeliveryText)
    const indexed=new Map()
    products.forEach(product=>{
      const key=normalizeFlavorName(product.name)
      if(!indexed.has(key))indexed.set(key,[])
      indexed.get(key).push(product)
    })
    return {...parsed,items:parsed.items.map(item=>{
      const matches=indexed.get(normalizeFlavorName(item.name))||[]
      const categories=[...new Set(matches.map(product=>product.product_type).filter(Boolean))]
      const chosenCategory=bulkDeliveryChoices[normalizeFlavorName(item.name)]||null
      const categoryMatches=matches.filter(product=>product.product_type===chosenCategory)
      const selectedMatch=matches.length===1?matches[0]:(categoryMatches.length===1?categoryMatches[0]:null)
      return {...item,matches,categories,selectedMatch}
    })}
  },[bulkDeliveryText,products,bulkDeliveryChoices,bulkDeliveryCategory])
  async function signIn(e){e.preventDefault();setBusy(true);const {data,error}=await supabase.auth.signInWithPassword({email,password});setBusy(false);if(error){notify('Nie udało się zalogować: '+error.message);return}const {data:record}=await supabase.from('admins').select('display_name').eq('user_id',data.user.id).maybeSingle();if(!record){await supabase.auth.signOut();notify('To konto nie ma uprawnień administratora.');return}setAdmin(record);setLoginOpen(false);setEmail('');setPassword('');setView('inventory');loadHistory();loadOrders();loadDeliveries();notify('Zalogowano pomyślnie')}
  async function signOut(){await supabase.auth.signOut();setView('catalog');setMobileMenu(false)}
  function openEditor(p,fromDelivery=false){setEditor(p||'new');setNewFromDelivery(Boolean(!p&&fromDelivery));setForm(p?{...p,price:p.price??'',quantity:String(p.quantity)}:{...emptyForm});setFile(null)}
  async function saveProduct(e){e.preventDefault();if(!isDawid)return;setBusy(true);let image_url=form.image_url||null
    try{
      if(file){if(!file.type.startsWith('image/')||file.size>5*1024*1024)throw Error('Zdjęcie musi być obrazem do 5 MB.');const ext=file.name.split('.').pop().toLowerCase();const path=`${crypto.randomUUID()}.${ext}`;const r=await supabase.storage.from('product-images').upload(path,file,{contentType:file.type});if(r.error)throw r.error;image_url=supabase.storage.from('product-images').getPublicUrl(path).data.publicUrl}
      const payload={name:form.name.trim(),description:form.description||'',price:form.price===''?null:Number(form.price),image_url,product_type:form.product_type||null}
      if(!payload.name)throw Error('Podaj nazwę produktu');if(payload.price!==null&&(!Number.isFinite(payload.price)||payload.price<0))throw Error('Nieprawidłowa cena')
      if(editor==='new'){const q=Number(form.quantity);if(!Number.isInteger(q)||q<0)throw Error('Podaj poprawną liczbę sztuk');payload.quantity=q;if(newFromDelivery){const {error}=await supabase.rpc('create_delivery_product',{p_name:payload.name,p_description:payload.description,p_price:payload.price,p_quantity:q,p_image_url:payload.image_url,p_product_type:payload.product_type});if(error)throw error}else{const {error}=await supabase.from('products').insert(payload);if(error)throw error}}
      else{const {error}=await supabase.from('products').update(payload).eq('id',editor.id);if(error)throw error}
      setEditor(null);setNewFromDelivery(false);await Promise.all([loadPublic(),loadHistory(),loadDeliveries()]);notify(newFromDelivery?'Nowy smak dodany do dostawy i nowości':'Produkt zapisany')
    }catch(err){notify(err.message)}finally{setBusy(false)}
  }
  async function adjust(p,delta){if(!isAdmin || (delta>0 && !isDawid))return;setBusy(true);const {error}=await supabase.rpc('adjust_stock',{p_product_id:p.id,p_delta:delta});if(error)notify(error.message);else{await loadPublic();await loadHistory();notify(`${delta>0?'Dodano':'Odjęto'} ${Math.abs(delta)} szt.`)}setBusy(false)}
  async function removeProduct(p){if(!isDawid)return;if(!confirm(`Usunąć produkt „${p.name}”? Historia operacji pozostanie zapisana.`))return;setBusy(true);const {error}=await supabase.from('products').delete().eq('id',p.id);if(error)notify(error.message);else{await loadPublic();await loadHistory();notify('Produkt usunięty')}setBusy(false)}

  function addToBasket(p,amount){
    if(!isAdmin)return
    const n=Number(amount)
    if(!Number.isInteger(n)||n<=0)return notify('Podaj prawidłową liczbę sztuk')
    const inBasket=basket[p.id]||0
    if(inBasket+n>p.quantity)return notify(`Za mało sztuk produktu: ${p.name}`)
    setBasket(prev=>({...prev,[p.id]:(prev[p.id]||0)+n}))
  }
  const basketItems=products.filter(p=>(basket[p.id]||0)>0)
  const basketPanel = basketItems.length>0 ? (<section className="basket-panel"><div className="basket-top"><h2><ShoppingBasket size={20}/> Koszyk zamówienia</h2><button className="outline-btn" onClick={()=>setBasket({})}>Wyczyść</button></div>{basketItems.map(p=><div className="basket-item" key={p.id}><strong>{p.name}</strong><div className="basket-adjust"><button disabled={busy} onClick={()=>setBasket(prev=>({...prev,[p.id]:Math.max(0,(prev[p.id]||0)-1)}))}>−</button><span>{basket[p.id]} szt.</span><button disabled={busy||(basket[p.id]||0)>=p.quantity} onClick={()=>addToBasket(p,1)}>+</button><button className="basket-remove" onClick={()=>setBasket(prev=>({...prev,[p.id]:0}))}><X size={15}/></button></div></div>)}<label className="order-note-label">Notatka do zamówienia (opcjonalnie)<input value={orderNote} maxLength={500} onChange={e=>setOrderNote(e.target.value)} placeholder="Np. dla kogo, numer klienta, uwagi" /></label><div className="basket-bottom"><strong>Łącznie: {basketItems.reduce((a,p)=>a+basket[p.id],0)} szt.</strong><button className="primary-btn" disabled={busy} onClick={submitBasket}>Złóż zamówienie</button></div></section>) : null
  async function submitBasket(){
    if(!isAdmin||busy||!basketItems.length)return
    if(!window.confirm(`Złożyć zamówienie na ${basketItems.reduce((a,p)=>a+basket[p.id],0)} szt. (${basketItems.length} pozycji)? Stan zmniejszy się od razu.`))return
    setBusy(true)
    try{
      const items=basketItems.map(p=>({product_id:p.id,quantity:basket[p.id]}))
      const {data:orderId,error}=await supabase.rpc('place_admin_order',{p_items:items,p_note:orderNote})
      if(error)throw error
      setBasket({});setOrderNote('')
      await Promise.all([loadPublic(),loadHistory(),loadOrders()])
      setView('orders')
      notify(`Złożono zamówienie #${orderId}`)
    }catch(err){notify('Nie udało się złożyć zamówienia: '+err.message)}finally{setBusy(false)}
  }
  async function saveSettings(e){e.preventDefault();setBusy(true);const {error}=await supabase.from('site_settings').update({store_name:newSettings.store_name.trim()||'STOCKROOM',price_list:newSettings.price_list||''}).eq('id',1);setBusy(false);if(error)notify(error.message);else{setSettingsEdit(false);loadPublic();notify('Cennik zaktualizowany')}}
  const [amounts,setAmounts]=useState({});const getAmount=p=>Math.max(1,Number(amounts[p.id])||1)
  return <div className="app">
    <div className="announcement-bar" aria-label="Nowa dostawa, nowe smaki"><div className="announcement-track" aria-hidden="true">{[0,1].map(group=><div className="announcement-group" key={group}>{Array.from({length:6},(_,i)=><span className="announcement-item" key={i}><span className="announcement-dot"/>NOWA DOSTAWA <span className="announcement-star">✦</span> NOWE SMAKI</span>)}</div>)}</div></div>\n    <header className="header"><div className="shell topbar"><button className="brand" onClick={()=>setView('catalog')}><span className="brand-mark"><Package size={21}/></span><span>{settings.store_name}<small>KATALOG PRODUKTÓW</small></span></button><nav className={mobileMenu?'nav open':'nav'}><button className={view==='catalog'?'nav-active':''} onClick={()=>{setView('catalog');setMobileMenu(false)}}>Produkty</button>{isAdmin&&<><button className={view==='inventory'?'nav-active':''} onClick={()=>{setView('inventory');setMobileMenu(false)}}>Zarządzanie</button>{isDawid&&<button className={view==='deliveries'?'nav-active':''} onClick={()=>{setView('deliveries');loadDeliveries();setMobileMenu(false)}}>Nowa dostawa</button>}<button className={view==='history'?'nav-active':''} onClick={()=>{setView('history');loadHistory();setMobileMenu(false)}}>Historia zmian</button><button className={view==='orders'?'nav-active':''} onClick={()=>{setView('orders');loadOrders();setMobileMenu(false)}}>Zamówienia</button></>}</nav><div className="header-actions">{isAdmin?<><span className="admin-chip"><ShieldCheck size={15}/>{admin.display_name}</span><button className="icon-button" aria-label="Wyloguj" title="Wyloguj" onClick={signOut}><LogOut size={19}/></button></>:<button className="login-link" onClick={()=>setLoginOpen(true)}><LogIn size={17}/> Panel administratora</button>}<button className="icon-button mobile-toggle" aria-label="Menu" onClick={()=>setMobileMenu(!mobileMenu)}><Menu size={22}/></button></div></div></header>
    {!configured&&<div className="demo-banner">Tryb podglądu — podłącz Supabase zgodnie z instrukcją README, aby uruchomić katalog i logowanie.</div>}
    {view==='catalog'?<main className="simple-public"><div className="shell simple-wrap">
      <section className="simple-pricing"><div><span className="simple-label">CENNIK</span><h1>Cennik</h1><div className="simple-pricing-text">{settings.price_list}</div></div>{isAdmin&&<button className="outline-btn" onClick={()=>setSettingsEdit(true)}><Pencil size={16}/> Edytuj cennik</button>}</section>
      {products.some(p=>p.quantity>0&&p.last_delivery_at&&Date.now()-new Date(p.last_delivery_at).getTime()<7*86400000)&&<section className="new-delivery-banner"><h2>Nowa dostawa · Nowości</h2><p>Nowe smaki i uzupełnione produkty z ostatnich 7 dni</p><div className="arrival-names">{products.filter(p=>p.quantity>0&&p.last_delivery_at&&Date.now()-new Date(p.last_delivery_at).getTime()<7*86400000).map(p=><span key={p.id}>{p.name}{p.is_new_arrival?' · NOWOŚĆ':''}</span>)}</div></section>}
      <section className="simple-products"><div className="simple-title"><h2>Produkty</h2><span>{filtered.length} produktów</span></div><div className="type-filters" role="group" aria-label="Filtr produktów">{[['all','Wszystkie'],['LQ','LQ'],['BB','BB'],['Twins','Twins']].map(([value,label])=><button key={value} className={typeFilter===value?'type-filter active':'type-filter'} aria-pressed={typeFilter===value} onClick={()=>setTypeFilter(value)}>{label}</button>)}</div>
      {isAdmin&&basketPanel}
      <div className="simple-grid">{filtered.map(p=><article key={p.id} className="simple-card"><div className="simple-photo">{p.is_new_arrival&&p.last_delivery_at&&Date.now()-new Date(p.last_delivery_at).getTime()<7*86400000&&<span className="flavor-new-badge">NOWOŚĆ</span>}{p.image_url?<img src={p.image_url} alt={p.name}/>:<Package size={52} strokeWidth={1}/>}</div><div className="simple-card-body">{p.product_type&&<span className="product-type-tag">{p.product_type}</span>}<h3>{p.name}</h3>{p.price!=null&&<div className="simple-price">{money(p.price)}</div>}{p.description&&<p>{p.description}</p>}<div className={p.quantity>0?'simple-stock':'simple-stock empty-stock'}><span className="status-dot"/>{p.quantity>0?`Dostępne: ${p.quantity} szt.`:'Brak na stanie'}</div>{isAdmin&&<div className="catalog-basket-controls"><button type="button" className="basket-add catalog-add" disabled={busy||p.quantity===0||(basket[p.id]||0)>=p.quantity} onClick={()=>addToBasket(p,1)}><ShoppingBasket size={16}/> Dodaj do koszyka</button>{(basket[p.id]||0)>0&&<span className="basket-quantity">W koszyku: {basket[p.id]} szt.</span>}</div>}</div></article>)}</div>
      {!filtered.length&&<div className="empty"><Package size={38}/><h3>Brak produktów</h3><p>{products.length?'Brak produktów z wybranym oznaczeniem.':'Produkty pojawią się tutaj po dodaniu przez administratora.'}</p></div>}</section></div></main>:view==='inventory'&&isAdmin?<main className="shell dashboard"><div className="dashboard-title"><div><div className="section-kicker">PANEL ADMINISTRACYJNY</div><h1>Zarządzanie magazynem</h1><p>Dodawaj produkty i aktualizuj stany magazynowe.</p></div><div className="inventory-header-actions"><button type="button" className="outline-btn" onClick={copyStock} disabled={!stockText}><Copy size={16}/> Kopiuj aktualny stan</button>{isDawid&&<button className="primary-btn" onClick={()=>openEditor(null)}><Plus size={18}/> Dodaj produkt</button>}</div></div><div className="stats inventory-stats"><div><span>Wszystkie produkty</span><strong>{products.length}</strong></div><div><span>Łączna liczba sztuk BB</span><strong>{products.filter(p=>p.product_type==='BB').reduce((a,p)=>a+Number(p.quantity||0),0)}</strong></div><div><span>Łączna liczba sztuk LQ</span><strong>{products.filter(p=>p.product_type==='LQ').reduce((a,p)=>a+Number(p.quantity||0),0)}</strong></div><div><span>Łączna liczba sztuk Twins</span><strong>{products.filter(p=>p.product_type==='Twins').reduce((a,p)=>a+Number(p.quantity||0),0)}</strong></div><div><span>Produkty dostępne</span><strong>{products.filter(p=>p.quantity>0).length}</strong></div></div><section className="delivery-panel"><div className="delivery-copy-head"><div><h2>Aktualny stan magazynu</h2><p>Produkty są rozdzielone na BB, LQ i Twins. Każdą listę skopiujesz osobno albo skopiujesz całe zestawienie naraz.</p></div><button type="button" className="outline-btn" onClick={copyStock} disabled={!stockText}><Copy size={16}/> Kopiuj aktualny stan</button></div>{stockBreakdownPanel}</section>{basketPanel}<p className="inventory-tip">{isDawid?'Możesz przyjmować dostawy, wydawać produkty oraz zarządzać katalogiem.':'Możesz wydawać produkty i korzystać z koszyka. Tylko Dawid może dodawać sztuki i edytować katalog.'}</p><div className="inventory-layout-toolbar"><div className="type-filters inventory-filters" role="group" aria-label="Filtr magazynu">{[['all','Wszystkie'],['LQ','LQ'],['BB','BB'],['Twins','Twins']].map(([value,label])=><button key={value} className={typeFilter===value?'type-filter active':'type-filter'} aria-pressed={typeFilter===value} onClick={()=>setTypeFilter(value)}>{label}</button>)}</div><div className="inventory-view-switch" role="group" aria-label="Sposób wyświetlania produktów"><button type="button" className={inventoryLayout==='list'?'selected':''} aria-pressed={inventoryLayout==='list'} onClick={()=>setInventoryLayout('list')}>Lista</button><button type="button" className={inventoryLayout==='tiles'?'selected':''} aria-pressed={inventoryLayout==='tiles'} onClick={()=>setInventoryLayout('tiles')}>Kafelki</button></div></div><div className={inventoryLayout==='tiles'?'inventory-list inventory-grid-view':'inventory-list'}>{filtered.map(p=><div className="inventory-row" key={p.id}><div className="inventory-thumbnail">{p.image_url?<img src={p.image_url} alt=""/>:<Package/>}</div><div className="inventory-name"><strong>{p.name}</strong>{p.product_type&&<span className="product-type-tag">{p.product_type}</span>}<small>{money(p.price)}</small></div><div className="inventory-controls"><span className="muted">Zmiana stanu:</span><input type="number" min="1" aria-label={`Liczba sztuk ${p.name}`} value={amounts[p.id]??1} onChange={e=>setAmounts({...amounts,[p.id]:e.target.value})}/><button className="round-btn minus" disabled={busy||p.quantity<getAmount(p)} title="Odejmij" onClick={()=>adjust(p,-getAmount(p))}><Minus size={17}/></button><span className="quantity-label">{p.quantity} szt.</span><button className="round-btn plus" disabled={busy||!isDawid} title="Dodaj" onClick={()=>adjust(p,getAmount(p))}><Plus size={17}/></button></div><div className="quick-issue"><span>Szybko wydaj:</span>{[1,5,10].map(n=><button key={n} disabled={busy||p.quantity<n} onClick={()=>adjust(p,-n)}>−{n}</button>)}{isDawid&&[1,5,10].map(n=><button className="quick-in" key={'plus'+n} disabled={busy} onClick={()=>adjust(p,n)}>+{n}</button>)}<button className="basket-add" disabled={busy||p.quantity<getAmount(p)||(basket[p.id]||0)+getAmount(p)>p.quantity} onClick={()=>addToBasket(p,getAmount(p))}><ShoppingBasket size={15}/> Do koszyka</button></div>{isDawid&&<div className="row-actions"><button title="Edytuj" onClick={()=>openEditor(p)}><Pencil size={18}/></button><button title="Usuń" onClick={()=>removeProduct(p)}><Trash2 size={18}/></button></div>}</div>)}{!products.length&&<div className="empty"><Package size={40}/><h3>Brak produktów</h3><p>Dodaj pierwszy produkt do magazynu.</p></div>}</div></main>:view==='deliveries'&&isDawid?<main className="shell dashboard"><div className="dashboard-title"><div><div className="section-kicker">PRZYJĘCIE TOWARU</div><h1>Nowa dostawa</h1><p>Uzupełnij istniejące smaki lub dodaj zupełnie nowy produkt ze zdjęciem i opisem.</p></div><button className="primary-btn" onClick={()=>openEditor(null,true)}><Plus size={18}/> Dodaj nowy smak</button></div>
      <section className="delivery-panel bulk-delivery-panel">
        <div className="delivery-copy-head"><div><h2>Dodaj dostawę z listy</h2><p>Wklej po jednej pozycji w wierszu, np. Peach lemonade x10. Istniejące smaki zostaną uzupełnione, a brakujące utworzone automatycznie. Jeśli nazwa występuje w kilku kategoriach (np. jednorazówka i liquid), system nie wybierze za Ciebie — wskaż właściwy rodzaj przy każdej takiej pozycji.</p></div></div>
        <textarea className="bulk-delivery-input" rows="9" value={bulkDeliveryText} onChange={e=>setBulkDeliveryText(e.target.value)} placeholder={'Peach lemonade x10\nFrozen grape x10\nGrape berry x20\nBlack dragon ice x10'} aria-label="Lista smaków i ilości do przyjęcia"/>
        {bulkDeliveryText.trim()&&<div className="bulk-delivery-preview">
          <div className="bulk-preview-heading"><strong>Podgląd dostawy</strong><span>{bulkDeliveryPreview.items.length} pozycji · {bulkDeliveryPreview.items.reduce((sum,item)=>sum+item.quantity,0)} szt.</span></div>
          {bulkDeliveryPreview.items.map((item,index)=><div className="bulk-preview-row" key={normalizeFlavorName(item.name)+index}>
            <span>{item.name}</span><strong>×{item.quantity}</strong>
            <span className={item.matches.length>1&&!item.selectedMatch?'bulk-match-error':item.selectedMatch?'bulk-match-existing':'bulk-match-new'}>{item.selectedMatch?'Istniejący · '+item.selectedMatch.product_type:item.matches.length>1?'Wybierz kategorię':'Nowy smak · '+bulkDeliveryCategory}</span>
            {item.matches.length>1&&<div className="bulk-match-category" role="group" aria-label={'Wybierz kategorię dla '+item.name}>{item.categories.map(type=><button type="button" key={type} className={item.selectedMatch?.product_type===type?'selected':''} aria-pressed={item.selectedMatch?.product_type===type} onClick={()=>setBulkDeliveryChoices(prev=>({...prev,[normalizeFlavorName(item.name)]:type}))}>{type==='BB'?'BB · Jednorazówka':type==='LQ'?'LQ · Liquid':type}</button>)}</div>}
          </div>)}
          {bulkDeliveryPreview.invalid.length>0&&<p className="bulk-invalid">Nie rozpoznano {bulkDeliveryPreview.invalid.length} linii: {bulkDeliveryPreview.invalid.map(item=>item.line).join(', ')}. Popraw format „Nazwa x10”.</p>}
          {bulkDeliveryPreview.items.some(item=>item.matches.length===0)&&<div className="bulk-category"><span>Kategoria dla nowych smaków:</span><div className="category-picker" role="group" aria-label="Kategoria nowych smaków">{['BB','LQ','Twins'].map(type=><button type="button" key={type} className={'category-option'+(bulkDeliveryCategory===type?' selected':'')} aria-pressed={bulkDeliveryCategory===type} onClick={()=>setBulkDeliveryCategory(type)}><span className="category-option-mark">{bulkDeliveryCategory===type?<X size={14}/>:null}</span><span>{type}</span></button>)}</div></div>}
        </div>}
        <label>Notatka do dostawy (opcjonalnie)<input value={bulkDeliveryNote} maxLength={500} onChange={e=>setBulkDeliveryNote(e.target.value)} placeholder="Np. dostawa poniedziałkowa"/></label>
        <button className="primary-btn" disabled={busy||!bulkDeliveryText.trim()||!bulkDeliveryPreview.items.length||bulkDeliveryPreview.invalid.length>0||bulkDeliveryPreview.items.some(item=>item.matches.length>1&&!item.selectedMatch)} onClick={submitBulkDelivery}><Truck size={18}/> Przyjmij całą listę</button>
      </section>
      <section className="delivery-panel"><div className="delivery-list">{products.map(p=><div className="delivery-row" key={p.id}><div className="inventory-thumbnail">{p.image_url?<img src={p.image_url} alt=""/>:<Package/>}</div><div><strong>{p.name}</strong><small>{p.product_type||'Bez oznaczenia'} · Aktualnie: {p.quantity} szt.</small></div><label>Nowa ilość<input type="number" min="0" step="1" value={deliveryAmounts[p.id]??''} placeholder="0" onChange={e=>setDeliveryAmounts(s=>({...s,[p.id]:e.target.value}))}/></label></div>)}</div>
      <label>Notatka do dostawy (opcjonalnie)<input value={deliveryNote} maxLength={500} onChange={e=>setDeliveryNote(e.target.value)} placeholder="Np. dostawa piątkowa"/></label>
      <button className="primary-btn" disabled={busy||!products.length} onClick={submitDelivery}><Truck size={18}/> Zapisz nową dostawę</button></section>
      <section className="delivery-panel"><div className="delivery-copy-head"><div><h2>Aktualny stan — lista do skopiowania</h2><p>Stan magazynu jest podzielony na BB, LQ i Twins; każdą część skopiujesz osobno lub razem.</p></div><button className="outline-btn" onClick={copyStock}><Copy size={16}/> Kopiuj listę</button></div>{stockBreakdownPanel}</section>
      <section className="delivery-panel"><h2>Ostatnie dostawy</h2>{deliveryLog.map(d=><div className="delivery-record" key={d.id}><strong>{dateTime(d.created_at)}</strong><span>{(d.stock_delivery_items||[]).map(i=>i.product_name+' +'+i.quantity).join(', ')}</span>{d.note&&<small>{d.note}</small>}</div>)}{!deliveryLog.length&&<p>Brak zapisanych dostaw.</p>}</section></main>:view==='history'&&isAdmin?<main className="shell dashboard"><div className="dashboard-title"><div><div className="section-kicker">REJESTR OPERACJI</div><h1>Historia magazynu</h1><p>Zmiany stanów i zrealizowane zamówienia. Złożenie zamówienia odejmuje sztuki tylko raz; realizacja nie zmienia stanów BB, LQ ani Twins. Starsze sumy mogą być szacunkowe.</p></div><button className="outline-btn" onClick={()=>{loadHistory();loadOrders()}}><RotateCcw size={17}/> Odśwież</button></div><div className="history-groups">{groupedHistory.map(group=><section className="history-group" key={group.key}>
<div className="history-group-heading"><div><strong>{group.actor}</strong><span className="history-group-day">{new Date(group.items[0].created_at).toLocaleDateString('pl-PL',{timeZone:'Europe/Warsaw',day:'2-digit',month:'long',year:'numeric'})}</span></div><span className="history-count">{group.items.length} {group.items.length===1?'operacja':'operacji'}</span></div>
<div className="history-entries">{group.items.map(h=>h.event_type==='fulfilled_order'?<div className="history-entry history-order-entry" key={h.id}><span className="history-hour">{new Date(h.created_at).toLocaleTimeString('pl-PL',{timeZone:'Europe/Warsaw',hour:'2-digit',minute:'2-digit'})}</span><div className="history-order-info"><strong className="history-product"><Check size={16}/> Zrealizowano zamówienie #{h.order_id}</strong><small>Złożył: {h.order_author||'Administrator'}</small><span className="history-order-products">{h.order_items.map(i=>i.product_name+' ×'+i.quantity).join(', ')||'Brak pozycji zamówienia'}</span><small className="history-order-no-deduction"><Check size={14}/> Bez zmiany stanu magazynu przy realizacji (0 szt. odjętych)</small>{h.order_note&&<small>Notatka: {h.order_note}</small>}</div><span className="history-order-badge">ZREALIZOWANE</span><div className="history-after"><span>Zamówienie: {h.order_items.reduce((total,i)=>total+Number(i.quantity||0),0)} szt. — odjęte wcześniej, przy złożeniu</span><HistoryTotals entry={h}/></div></div>:<div className="history-entry" key={h.id}><span className="history-hour">{new Date(h.created_at).toLocaleTimeString('pl-PL',{timeZone:'Europe/Warsaw',hour:'2-digit',minute:'2-digit'})}</span><strong className="history-product">{h.product_name}</strong><span className={h.change_amount>0?'change in':'change out'}>{h.change_amount>0?<ArrowUpRight size={15}/>:<ArrowDownRight size={15}/>} {h.change_amount>0?'+':''}{h.change_amount} szt.</span><div className="history-after">Produkt: {h.quantity_after} szt.<HistoryTotals entry={h}/></div></div>)}</div>
</section>)}{!combinedHistory.length&&<div className="empty"><History size={40}/><h3>Brak historii</h3><p>Historia pojawi się po zmianie stanu magazynowego lub realizacji zamówienia.</p></div>}</div></main>:view==='orders'&&isAdmin?<main className="shell dashboard">
      <div className="dashboard-title"><div><div className="section-kicker">ZAMÓWIENIA ADMINISTRATORÓW</div><h1>Zamówienia</h1><p>Złożenie zamówienia od razu odejmuje sztuki z magazynu. Realizację potwierdza wyłącznie Dawid.</p></div><button className="outline-btn" onClick={loadOrders}><RotateCcw size={17}/> Odśwież</button></div>
      <div className="stats"><div><span>Oczekujące</span><strong>{orders.filter(o=>o.status==='oczekuje').length}</strong></div><div><span>Zrealizowane</span><strong>{orders.filter(o=>o.status==='zrealizowane').length}</strong></div><div><span>Wszystkie zamówienia</span><strong>{orders.length}</strong></div></div>
      <div className="orders-grid">{orders.map(o=><section className="order-card" key={o.id}>
        <div className="order-head"><div><strong>Zamówienie #{o.id}</strong><p>Złożył: <b>{o.created_by_name}</b> · {dateTime(o.created_at)}</p></div><span className={o.status==='zrealizowane'?'order-status done':'order-status pending'}>{o.status==='zrealizowane'?'Zrealizowane':'Oczekuje'}</span></div>
        <div className="order-lines">{(o.admin_order_items||[]).map((it,i)=><div key={i} className="order-line"><span>{it.product_name}</span><strong>{it.quantity} szt.</strong></div>)}</div>
        {o.note&&<p className="order-note">Notatka: {o.note}</p>}
        <div className="order-foot"><span>Łącznie: {(o.admin_order_items||[]).reduce((n,it)=>n+it.quantity,0)} szt.{o.completed_at?` · Zrealizowano: ${dateTime(o.completed_at)}`:''}</span>
          {isDawid&&o.status==='oczekuje'&&<button className="primary-btn" disabled={busy} onClick={()=>completeOrder(o.id)}><Check size={17}/> Zrealizowane</button>}
        </div>
      </section>)}{!orders.length&&<div className="empty"><ClipboardList size={38}/><h3>Brak zamówień</h3><p>Dodaj produkty do koszyka w zakładce Zarządzanie, aby złożyć pierwsze zamówienie.</p></div>}</div>
    </main>:null}
    <footer><div className="shell footer"><span><Package size={17}/> {settings.store_name}</span><span>Katalog produktów i zarządzanie magazynem</span></div></footer>
    {notice&&<div className="toast">{notice}<button onClick={()=>setNotice('')}><X size={15}/></button></div>}
    {loginOpen&&<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setLoginOpen(false)}}><div className="modal small"><div className="modal-header"><div><div className="section-kicker">DOSTĘP PRYWATNY</div><h2>Logowanie administratora</h2></div><button onClick={()=>setLoginOpen(false)}><X/></button></div><form onSubmit={signIn}><label>Adres e-mail<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required autoComplete="username"/></label><label>Hasło<input type="password" value={password} onChange={e=>setPassword(e.target.value)} required autoComplete="current-password"/></label><button disabled={busy||!configured} className="primary-btn full" type="submit"><LogIn size={18}/> Zaloguj się</button><p className="hint">Dostęp mają wyłącznie upoważnieni administratorzy.</p></form></div></div>}
    {editor&&<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setEditor(null)}}><div className="modal"><div className="modal-header"><div><div className="section-kicker">MAGAZYN</div><h2>{editor==='new'?(newFromDelivery?'Nowy smak z dostawy':'Nowy produkt'):'Edytuj produkt'}</h2></div><button onClick={()=>setEditor(null)}><X/></button></div><form onSubmit={saveProduct}><label>Nazwa produktu *<input value={form.name} onChange={e=>setForm({...form,name:e.target.value})} required maxLength="150" placeholder="np. Produkt premium"/></label><div className="category-field"><span className="category-field-label">Oznaczenie produktu *</span><div className="category-picker" role="group" aria-label="Oznaczenie produktu">{['BB','LQ','Twins'].map(type=><button key={type} type="button" className={'category-option'+(form.product_type===type?' selected':'')} aria-pressed={form.product_type===type} onClick={()=>setForm({...form,product_type:type})}><span className="category-option-mark">{form.product_type===type?<X size={14}/>:null}</span><span>{type}</span></button>)}</div></div><label>Opis (opcjonalnie)<textarea rows="2" value={form.description} onChange={e=>setForm({...form,description:e.target.value})} placeholder="Krótki opis produktu"/></label><div className="form-grid"><label>Cena w PLN (opcjonalnie)<input type="number" step="0.01" min="0" value={form.price} onChange={e=>setForm({...form,price:e.target.value})} placeholder="Cena na zapytanie"/></label>{editor==='new'&&<label>Początkowy stan (szt.)<input type="number" min="0" step="1" value={form.quantity} onChange={e=>setForm({...form,quantity:e.target.value})} required/></label>}</div><label>Zdjęcie produktu <span className="hint-inline">(JPG, PNG, WEBP, GIF do 5 MB)</span><div className="file-drop"><ImagePlus size={21}/><span>{file?file.name:'Wybierz zdjęcie z urządzenia'}</span><input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={e=>setFile(e.target.files?.[0]||null)}/></div></label><label>Lub adres URL zdjęcia<input type="url" value={form.image_url||''} onChange={e=>setForm({...form,image_url:e.target.value})} placeholder="https://..."/></label><button className="primary-btn full" disabled={busy} type="submit"><Save size={17}/> Zapisz produkt</button></form></div></div>}
    {settingsEdit&&<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setSettingsEdit(false)}}><div className="modal"><div className="modal-header"><div><div className="section-kicker">USTAWIENIA KATALOGU</div><h2>Edytuj cennik</h2></div><button onClick={()=>setSettingsEdit(false)}><X/></button></div><form onSubmit={saveSettings}><label>Nazwa sklepu<input value={newSettings.store_name||''} onChange={e=>setNewSettings({...newSettings,store_name:e.target.value})} maxLength="60"/></label><label>Treść cennika / informacji<textarea rows="8" value={newSettings.price_list||''} onChange={e=>setNewSettings({...newSettings,price_list:e.target.value})} placeholder="Np. Ceny hurtowe od 10 szt. — kontakt..."/></label><p className="hint">Tekst ten wyświetli się na górze strony. Możesz też ustawić ceny osobno dla produktów.</p><button className="primary-btn full" disabled={busy} type="submit"><Save size={17}/> Zapisz cennik</button></form></div></div>}
  </div>
}

createRoot(document.getElementById('root')).render(<App/>)
