# Sklep / magazyn — instrukcja uruchomienia

Gotowy projekt strony internetowej (React + Vite + Supabase), w języku polskim.

## Funkcje

- Publiczny katalog: nazwa, zdjęcie, opis, opcjonalna cena, ilość sztuk, status dostępności.
- Cennik / komunikat cenowy na górze, edytowany przez administratora.
- Panel adminów: dodawanie / edycja / usuwanie produktów, przesyłanie zdjęć, dodawanie i odejmowanie sztuk.
- Historia magazynu: data i godzina, produkt, osoba, różnica i końcowy stan.
- Wspólna baza online; blokada operacji i historii dla niezalogowanych osób.
- Responsywny wygląd na telefonach.

## Konfiguracja (ok. 15 minut dla osoby technicznej)

1. Załóż darmowy projekt w https://supabase.com (baza i konta użytkowników).
2. Wejdź do `SQL Editor`, wklej zawartość `database.sql` i uruchom.
3. W `Authentication > Providers > Email` **wyłącz rejestrację publiczną** (`Allow new users to sign up`), jeśli korzystasz wyłącznie z kont tworzonych przez administratora.
4. W `Authentication > Users` utwórz dokładnie trzy konta (Add user), ustaw hasła i oznacz maile jako potwierdzone. Skopiuj ich identyfikatory `UUID`.
5. W `SQL Editor` uruchom zapytanie, wstawiając prawdziwe UUID i imiona:

```sql
insert into public.admins (user_id, display_name) values
('UUID-PIERWSZEJ-OSOBY', 'Administrator 1'),
('UUID-DRUGIEJ-OSOBY', 'Administrator 2'),
('UUID-TRZECIEJ-OSOBY', 'Administrator 3');
```

6. W `Project Settings > API` skopiuj `Project URL` oraz `publishable key` (lub starszy `anon public key`). **NIGDY** nie wstawiaj `service_role` ani `secret key` do aplikacji frontendowej.
7. Skopiuj `.env.example` do `.env` i wpisz te dwie wartości.
8. Zainstaluj Node.js 20+, potem w katalogu projektu uruchom:

```bash
npm install
npm run dev
```

9. Otwórz adres z terminala, zwykle `http://localhost:5173`.
10. Aby udostępnić sklep online: umieść repozytorium na GitHub i wdroż przez Vercel/Netlify. Ustaw tam te same dwie zmienne środowiskowe `VITE_SUPABASE_URL` i `VITE_SUPABASE_ANON_KEY`.

## Użytkowanie

- Odwiedzający bez logowania widzą katalog i ceny.
- Administrator klika „Panel administratora”, loguje się podanym wcześniej mailem i hasłem.
- W „Zarządzanie” może dopisywać produkty, modyfikować i usuwać je oraz zwiększać lub zmniejszać ilość o podaną liczbę.
- „Historia zmian” zapisuje każdą zmianę ilości (także początkowy stan produktu, jeśli > 0). Operacje pozostają w historii także po usunięciu produktu.
- Administrator w katalogu może edytować cennik.

## Ważne

- Projekt wymaga Supabase — nie działa jako współdzielony magazyn bez bazy. Połączenie nie jest dostarczane w ZIP, bo wymaga Twojego konta.
- Historia w UI pokazuje ostatnie 300 zmian; w bazie pozostają wszystkie.
- Odczyt stanów jest aktualizowany przy odświeżeniu i subskrypcji zdarzeń, o ile w Supabase skonfigurowana jest publikacja realtime tabel. Bez publikacji dane są zawsze aktualne po ponownym otwarciu strony, a zapis administratora od razu odświeża jego widok.
- Zdjęcia są publicznie dostępne przez link — nie wstawiaj prywatnych zdjęć.
- Przed wdrożeniem komercyjnym warto skonfigurować własną domenę, politykę prywatności, kopie zapasowe, CAPTCHA / ochronę logowania.
- Dostęp mają użytkownicy z tabeli `admins`. Aby było ich dokładnie trzech, dodaj tylko trzy konta i trzy rekordy administracyjne.

## Prosty wygląd strony głównej
Strona publiczna nie ma żadnych kategorii ani filtrowania: na górze znajduje się cennik, a poniżej wszystkie dodane produkty wraz ze zdjęciem, nazwą, opcjonalną ceną i dostępnością. Panel magazynu i historia pozostają widoczne wyłącznie dla administratorów.
