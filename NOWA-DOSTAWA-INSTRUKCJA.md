# Nowa dostawa — instrukcja bezpiecznego wdrożenia

Zmiany są przygotowane na gałęzi `feature/nowa-dostawa-2026-10-31`, nie na `main`. Nie są opublikowane.

## Przed publikacją
1. Zrób kopię bazy danych Supabase i przetestuj najpierw na kopii projektu.
2. W Supabase SQL Editor wykonaj `NOWA-DOSTAWA-SUPABASE.sql`. Migracja dodaje `products.last_delivery_at`, tabele dostaw i funkcję `receive_stock_delivery`.
3. Zbuduj/uruchom nową gałąź, np. `npm install && npm run build`. Przetestuj przyjęcie na dwóch produktach, historię, uprawnienia i zamówienia.
4. Dopiero potem scal gałąź z `main`. Netlify podłączone do `main` opublikuje kod.

## Jak działa
- Tylko zalogowany Dawid widzi sekcję „Nowa dostawa”.
- Wybiera istniejące produkty z zachowanymi zdjęciami/opisami, podaje *liczbę nowych sztuk* i zapisuje jedną dostawę.
- Funkcja bazy w pojedynczej transakcji zwiększa ilości, zapisuje pozycje dostawy i ustawia `last_delivery_at`; wcześniejszy trigger magazynowy nadal zapisuje każdą zmianę.
- Publiczna sekcja „Nowa dostawa · Nowości” pokazuje dostępne produkty przyjęte w ostatnich 7 dniach.
- „Aktualny stan — lista do skopiowania” zawiera **wszystkie produkty aktualnie dostępne**, np. `Smak X x2`; nie tylko ostatnią dostawę.
- Jeżeli kopiowanie do schowka jest zablokowane, treść można zaznaczyć ręcznie w polu.
- Uprawnienie do zapisu jest sprawdzane w funkcji SQL, nie tylko na ekranie.
- Nie ma nowej migracji dla formularza ani filtrowania LQ/BB.

## Uwaga
Nie uruchamiaj ponownie całego starego pliku `database.sql`. Przetestuj szczególnie poprzednie funkcje `place_admin_order`, `complete_admin_order` i `adjust_stock`: ta zmiana nie powinna ich zastępować. Nie zatwierdzaj wdrożenia bez testu kompilacji i zachowania danych.
