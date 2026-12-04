# LossMap

**Pronalazi krađu električne energije poređenjem energije koju svaka trafostanica isporuči sa onim što izmere brojila njenih kupaca.**

🔗 **Demo:** _dodati link posle objavljivanja_ · 🇬🇧 [English version](README.md)

![LossMap](docs/screenshot.png)
<!-- TODO: dodati snimak ekrana mape sa izabranom trafostanicom -->

---

## Šta radi

LossMap traži **netehničke gubitke** (krađu, neovlašćene priključke, neispravna brojila) u niskonaponskoj distributivnoj mreži, na dva nivoa:

1. **Nivo trafostanice: gde?** Za svaku trafostanicu (TS 10/0,4 kV) računa bilans energije:

   ```
   gubici = (energija isporučena iz TS + energija koju prozjumeri predaju u mrežu − energija izmerena kod kupaca)
            / (isporučena + predata)
   ```

   Određeni gubici su uvek normalni (tehnički gubici: kablovi i transformator se zagrevaju), ovde oko **5–7 %**. Trafostanica koja gubi znatno više je sumnjiva.

2. **Nivo mernog mesta: ko?** Za svako merno mesto upoređuje poslednja 3 meseca sa **ista 3 meseca godinu dana ranije** (ista sezona, pa grejanje ne kvari poređenje). Nagli veliki pad potrošnje je tipičan znak zaobiđenog brojila.

3. **Kombinacija oba nivoa** daje zaključak koji ekipi na terenu govori šta da traži:

| | **pala potrošnja kod nekog kupca** | **nijedan kupac nema pad** |
|---|---|---|
| **TS gubi energiju** 🔴🟠 | 🔍 **zaobiđeno brojilo**: proveriti to merno mesto | ⚡ **neovlašćeni priključak**: proveriti područje |
| **TS je u redu** 🟢 | ✅ **nije krađa**: prazna kuća ili slično | ✅ sve je u redu |

Trafostanica bez kontrolnog brojila je prikazana **sivo**: bilans nije moguć, i aplikacija to kaže umesto da nagađa.

**Pragovi:** TS: tromesečni gubici < 8 % zeleno, 8–12 % narandžasto, ≥ 12 % crveno. Merno mesto: promena ≤ −50 % crveno, ≤ −30 % narandžasto.

---

## Zašto su stvarni podaci teški, i kako ih LossMap rešava

Podaci distribucije ne stižu kao uredni mesečni brojevi. LossMap radi sa podacima kakve ima stvarna distribucija:

| Problem | Šta LossMap radi |
|---|---|
| Brojilo pokazuje **stanje registra** (broj koji raste), a ne potrošnju | Potrošnja = razlika dva očitavanja **istog brojila**. Kad se brojilo zameni, novo kreće od 0. |
| **Procenjena** očitavanja (niko nije očitao brojilo) | Preskaču se. Pogrešna procena pravi negativnu potrošnju u sledećem mesecu, što bi izgledalo kao krađa. Sledeće stvarno očitavanje ionako sadrži tačan zbir. |
| Od juna 2025. klasična brojila se očitavaju **na 3 meseca** | Svaki interval se deli na mesece prema **sezonskom profilu tog mernog mesta**, izračunatom iz godina sa mesečnim očitavanjem. Merna mesta bez takve godine pozajmljuju prosečan profil mesta sa istim načinom grejanja. |
| Očitavanja **različitih dana** | Energija se raspoređuje po danima intervala, pa sabira po kalendarskim mesecima. |
| **Nedostajući dani** u podacima kontrolnog brojila na TS | Mesečni zbir se srazmerno uvećava na ceo mesec. |
| **Prozjumeri** (solarni paneli) predaju energiju u mrežu | Predata energija se dodaje ulaznoj. Bez toga TS sa solarom leti pokazuje negativne gubitke. |
| Meseci na ivicama podataka su **nepotpuni** | Koriste se samo meseci u kojima je svako merno mesto pokriveno svakog dana. |
| Deljenje intervala na mesece ima neku grešku | TS se ocenjuje prema **tromesečnim gubicima**, gde se greške susednih meseci poništavaju. |

**Iskreno ograničenje:** uz tromesečno očitavanje aplikacija vidi *da* je potrošnja pala, ali ne i *kog dana*. Pad se vidi razvučen preko celog intervala očitavanja. Pametna brojila sa mesečnim očitavanjem to rešavaju.

---

## Kako radi

```
CSV izvoz iz sistema distribucije
        │
        ▼
Stranica za uvoz (import.html)
  prepoznaje vrstu fajla, proverava svaki red, prevodi prirodne ključeve
  (šifra TS, ED broj, serijski broj brojila) u interne id-jeve, upisuje ili ažurira
        │
        ▼
SQLite baza (lossmap.db)
        │
        ▼
build.js
  očitavanja ──► intervali ──► sezonski profili ──► monthly_consumption
  station_energy + monthly_consumption ───────────► station_balance
        │
        ▼
server.js (REST API)  ──►  mapa, prikaz TS i mernog mesta (Leaflet, Chart.js)
```

### Model podataka

Ključna ideja: **kupac, merno mesto i brojilo su tri različite stvari.** Merno mesto se nikad ne pomera i pripada jednoj trafostanici. Brojilo na njemu može da se zameni, a kupac može da se promeni.

| Tabela | Sadržaj |
|---|---|
| `stations` | Trafostanice: snaga, gubici praznog hoda i gubici opterećenja, da li postoji kontrolno brojilo, koordinate |
| `metering_points` | Merna mesta: ED broj, trafostanica, adresa, kategorija, tarifa, način grejanja |
| `customers` | Ko je imao ugovor na mernom mestu, i od kada do kada |
| `meters` | Uređaji: vrsta (elektromehaničko, elektronsko, pametno), dvosmerno, ugrađeno / skinuto |
| `readings` | Stanja registara: VT, NT, predata energija, i vrsta očitavanja (daljinsko, terensko, samoočitavanje, procena) |
| `station_energy` | Dnevna energija sa kontrolnog brojila svake TS |
| `inspections` | Rezultati kontrola mernih mesta |
| `monthly_consumption` | *računa build.js*: potrošnja i predata energija po mernom mestu i mesecu, sa kolonama o kvalitetu podataka |
| `station_balance` | *računa build.js*: isporučeno, potrošeno, predato, mesečni i tromesečni gubici po TS |

---

## Test podaci

Repozitorijum sadrži **simulirane** podatke (bez stvarnih kupaca; sva imena su izmišljena):

- 5 trafostanica, 114 mernih mesta, očitavanja od decembra 2023. do januara 2026.
- realistične smetnje: uvođenje pametnih brojila, neispravno brojilo zamenjeno posle kontrole, tromesečno očitavanje od juna 2025, procenjena očitavanja, nedostajući dani u podacima TS, prodata kuća sa novim kupcem
- **podmetnuti slučajevi** koje aplikacija treba da pronađe:

| TS | Podmetnut slučaj | Šta LossMap prikazuje |
|---|---|---|
| zapad | zaobiđeno brojilo od oktobra 2025. | 🟠 gubici 11,2 %, jedno merno mesto −64 % → *proveriti to brojilo* |
| istok1 | neovlašćeni priključak bez brojila od februara 2025. | 🔴 gubici 14,9 %, nijedan pad → *mogući neovlašćeni priključak* |
| centar | kuća ostala prazna od juna 2025. | 🟢 gubici 6,5 %, jedno merno mesto −91 % → *nije krađa* |
| istok2 | prozjumer sa solarnim panelima | 🟢 gubici 6,3 %, predata energija ispravno uračunata |
| sever | nema kontrolnog brojila na TS | ⚪ *bilans nije moguć* |

---

## Tehnologije

- **Backend:** Node.js, Express
- **Baza:** SQLite (better-sqlite3)
- **Frontend:** čist HTML, CSS i JavaScript, Leaflet sa OpenStreetMap-om, Chart.js

Namerno bez frontend frameworka: aplikacija je mala, a čist JavaScript je čini lakom za čitanje.

## Pokretanje

```bash
npm install
node build.js     # računa mesečnu potrošnju i bilanse trafostanica
node server.js    # http://localhost:3000
```

Stranica za uvoz je na `/import.html`. Na njoj je opisan svaki format fajla, uz šablon za preuzimanje.

## API

| Ruta | Vraća |
|---|---|
| `GET /api/stations` | sve trafostanice |
| `GET /api/stations/:id` | jednu trafostanicu |
| `GET /api/monthly_losses/:id` | mesečni bilans TS (isporučeno, potrošeno, predato, gubici, tromesečni gubici) |
| `GET /api/stations/:id/houses` | merna mesta TS sa trenutnim kupcem |
| `GET /api/stations/:id/drops` | poslednja 3 meseca u odnosu na godinu ranije, za svako merno mesto TS |
| `GET /api/houses/:id` | jedno merno mesto |
| `GET /api/houses/:id/consumption` | istorija mesečne potrošnje |
| `GET /api/houses/:id/inspections` | istorija kontrola |
| `GET /api/import/formats` | opisi formata fajlova za uvoz |
| `POST /api/import/:type` | uvoz jednog CSV fajla |
| `POST /api/rebuild` | ponovno računanje posle uvoza |

## Struktura projekta

```
├── server.js        API i uvoz
├── build.js         očitavanja → mesečna potrošnja → bilans TS
├── importer.js      formati fajlova, provera redova, upis ili ažuriranje
├── schema.sql       struktura baze
├── lossmap.db       SQLite baza sa test podacima
└── public/
    ├── index.html, app.js       mapa, prikaz TS i mernog mesta
    ├── import.html, import.js   stranica za uvoz
    └── style.css
```

---

## Ograničenja

- Podaci su simulirani. Metoda prati praksu koju opisuju distribucije (vidi ispod), ali nije proverena na stvarnim podacima.
- Na besplatnom hostingu uvezeni podaci se gube kad se server ponovo pokrene. Demo uvek kreće od test podataka.
- Isti pragovi (8 % / 12 %) za sve trafostanice, umesto očekivanih tehničkih gubitaka svake TS.
- Pretpostavlja da je svako merno mesto vezano za pravu trafostanicu. Pogrešna veza čini da jedna TS izgleda kao da gubi energiju, a druga kao da je dobija.
- Nema korisničkih naloga ni prava pristupa. Dovoljno za demo, ne i za produkciju.

## Šta bih dodao sledeće

- **Očekivani tehnički gubici po TS**, iz podataka o transformatoru (gubici praznog hoda i opterećenja) i istorije TS, tako da aplikacija prikazuje *višak* gubitaka umesto jednog praga za sve
- **Lista prioriteta za kontrolu**: trafostanice i merna mesta poređani po energiji koja nedostaje
- **Radni nalozi**: crvenu TS poslati direktno u sistem održavanja ekipe na terenu
- **Profili prema vremenu**: dnevna energija TS za prilagođavanje sezonskog oblika tekuće godine
- **Standardna razmena podataka** (IEC 61968-9 / CIM) za uvoz iz sistema za merenje i MDM-a
- Automatski testovi

## Literatura

- J. Skorupski, A. Gojević: [Smanjenje gubitaka u niskonaponskoj mreži kroz kontrolu mjernih mjesta i utvrđivanje neovlaštene potrošnje električne energije](https://mail.ho-cired.hr/images/OPATIJA2018/Referati_po_studijskim_odborima/SO6/SO6-18.pdf), HO CIRED 2018 (HEP-ODS Elektra Slavonski Brod): metoda bilansa TS u praksi
- M. Kostić, D. Stefanović-Kostić: [Izazovi korišćenja veštačke inteligencije u otkrivanju netehničkih gubitaka](https://www.cired.rs/wp-content/uploads/Radovi/2024/STK4/R-4.16_235.pdf), CIRED Srbija 2024 (Elektrodistribucija Srbije, AERS)
- Glauner et al.: [The Challenge of Non-Technical Loss Detection using Artificial Intelligence: A Survey](https://arxiv.org/abs/1606.00626), 2017

## Autor

Nebojša _[prezime]_ · _[email]_ · _[LinkedIn]_
