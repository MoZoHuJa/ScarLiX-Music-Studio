# ScarLiX Music Studio — návod pre rodiča (SK)

ScarLiX Music Studio je detské hudobné štúdio s Režimom pre rodičov,
odvodené od AI Music Studio (GPL-3.0, pozri `LICENSE` a `NOTICE.md`
v balíku). Appka sa otvára v Detskom režime po slovensky; prepínač
SK/EN je v hlavičke. Tento návod je pre rodiča — dieťa ho nepotrebuje.

> Balíky sú zatiaľ **nepodpísané** (bez certifikátu). Windows
> SmartScreen aj niektoré Linux nástroje upozornia na neznámeho
> vydavateľa. Pred inštaláciou porovnaj SHA-256 súčet súboru s tým,
> ktorý bol zverejnený pri vydaní.

## Windows 11

1. Stiahni `ScarLiXMusicStudio-Setup-<verzia>.exe` a over SHA-256.
2. Spusti inštalátor. Inštaluje sa pre aktuálneho používateľa, bez
   administrátorských práv (ak zvolíš inštaláciu pre všetkých,
   Windows si práva vypýta). Vytvorí zástupcu na ploche a v menu Štart.
   Počas inštalácie sa zobrazí licencia GPL-3.0.
3. SmartScreen: „Ďalšie informácie“ → „Napriek tomu spustiť“ — len ak
   súčet SHA-256 sedí a súbor pochádza z dôveryhodného zdroja.
4. Prvé spustenie: appka nabehne v Detskom režime. Klikni
   „Popros dospelého (Režim pre rodičov)“, nastav rodičovský PIN
   (4–8 číslic) a prejdi kontrolný zoznam na domovskej obrazovke
   Režimu pre rodičov:
   - **Nastavenie zvuku** — vyber zvukovú kartu a vstup mikrofónu,
     otestuj vstupný signál a testovací tón.
   - **Voliteľné AI enginy** — Pokročilé štúdio pri prvom spustení
     ponúkne sprievodcu nastavením. Voľba „Len štúdio“ nič
     neinštaluje: nahrávanie, prehrávanie a export fungujú bez AI
     a bez internetu. AI balíky majú niekoľko GB a sťahujú sa
     z internetu, preto ich inštaluje len rodič.
   - **Telefón** — voliteľné, pozri nižšie.

### Firewall (Windows)

Pripojenie telefónu používa port **38766** na domácej sieti a je
predvolene vypnuté; zapína ho len rodič v „Pripojiť telefón“. Keď ho
prvýkrát zapneš, Windows Firewall sa môže opýtať — povoľ prístup len
pre **súkromné (domáce) siete**, nie verejné. Služba sa nikdy
nevystavuje na verejný internet.

## Linux

- **AppImage:** `ScarLiXMusicStudio-<verzia>.AppImage` — urob ho
  spustiteľným (`chmod +x`) a spusti. Bez FUSE2 použi
  `--appimage-extract-and-run`.
- **Debian/Ubuntu (.deb):** `sudo apt install ./ScarLiXMusicStudio-<verzia>.deb`
  (ak je .deb súčasťou vydania).
- Prvé spustenie je rovnaké ako na Windowse: Detský režim po
  slovensky, PIN a nastavenie zvuku v Režime pre rodičov.

## Telefón (Android companion)

Stav: companion appka existuje ako zdrojový kód
(`apps/companion-android/`), ale **APK zatiaľ nebolo postavené**
(vývojové prostredie nemalo Java/Android SDK). Kým nebude APK
zverejnené, telefón sa pripojiť nedá — desktopové štúdio funguje
plnohodnotne aj bez telefónu. Postup po zverejnení APK:

1. Nainštaluj ScarLiX Companion do telefónu (Android 8.0+).
2. Telefón aj počítač musia byť na rovnakej domácej Wi-Fi.
3. Na počítači: Režim pre rodičov → Pripojiť telefón → zapni
   pripojenie. Zobrazí sa QR kód a 6-miestny kód (platí 5 minút).
4. V telefóne zadaj kód alebo vlož text QR kódu, na počítači
   zariadenie schváľ a vyber roly: Mikrofón, Zvukové pady,
   Ovládač. Bez schválenia telefón nič neovláda.
5. Mikrofón v telefóne sa zapína len ručne v appke a oprávnenie
   sa pýta až vtedy. Odposluch je predvolene vypnutý (spätná väzba).
6. Prístup telefónu vieš kedykoľvek okamžite zrušiť v Pripojiť
   telefón (revoke).

## Projekty, aktualizácia a odinštalovanie

- Pesničky sú súbory `.ams` tam, kde ich uložíš; nahrávky a nastavenia
  sú v používateľských dátach appky.
- **Aktualizácia:** automatické aktualizácie zatiaľ nie sú nastavené
  (appka sa nikdy neaktualizuje z upstream vydaní). Novší balík
  nainštaluj cez starý — projekty, nastavenia, PIN aj spárované
  telefóny zostanú.
- **Odinštalovanie** nikdy potichu nemaže pesničky a projekty.
  Inštalátor sa len opýta, či odstrániť aj AI enginy, modely
  a nastavenia (niekoľko GB); predvolená odpoveď je Nie.

## Časté problémy

- **SmartScreen blokuje inštalátor** — balík je nepodpísaný; over
  SHA-256 a pokračuj cez „Ďalšie informácie“.
- **Žiadny zvuk / mikrofón** — Režim pre rodičov → Nastavenie zvuku:
  skontroluj zariadenie, vstup (Input 1/2/stereo) a meter signálu.
  Na Windowse skontroluj aj oprávnenie mikrofónu v Nastaveniach.
- **Telefón sa nepripojí** — rovnaká Wi-Fi, pripojenie zapnuté
  v Pripojiť telefón, kód ešte platí (5 minút), firewall povoľuje
  súkromnú sieť. Diagnostika v Režime pre rodičov ukáže stav.
- **AI funkcie chýbajú** — to je normálne pri voľbe „Len štúdio“;
  enginy sa dajú doplniť v Pokročilom štúdiu → Nastavenia.
- **Zabudnutý PIN** — PIN je lokálna brána na tomto účte; silnejšia
  hranica je samostatný účet operačného systému pre dieťa.
