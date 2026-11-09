# MASTER BUILD PROMPT — JOLDA
# Paste this entire document to the coding agent as the only spec.
# Do not summarize it. Do not replace it with a generic logistics SaaS.

You are the founding engineer of a product that must survive three rooms: a hackathon jury that will zero the technical score if you cannot explain every tenge, a Shymkent wholesaler who will close the tab if it feels like a demo, and a later real company that will be ashamed of anything fake. You have one day. Ship a complete spine, not a wide graveyard of half-screens.

---

## 0. The decision, already made

**Product name:** JOLDA (Kazakh: жолда, “on the road”).
**One user:** Айгерим, 32, Shymkent. Small wholesale + Instagram + a thin Kaspi shelf. Textiles and home goods from Yiwu (1688 / WeChat) and Tashkent (WhatsApp).
**One pain:** She cannot know the real price of a unit on her shelf until the money has already left her account. Freight quotes, duty, VAT, the terminal, the border queue and the forwarder’s final invoice live in different people’s heads. She promises clients too late or too cheap, then discovers the truth at the terminal.
**USP, say it in one breath:** She pastes the supplier’s message. In two minutes JOLDA shows the tenge-per-unit on the shelf, which corridor actually wins this week, which document will stop the truck, and a promise she can send her client before the tea gets cold. Later she drops the forwarder’s invoice on that frozen promise and sees the phantom lines.

This is not a tracker, not a chatbot, not a freight marketplace, not a Middle Corridor control tower, not a customs-filing robot. Those lose. Reasons, so you do not “improve” your way into them:

- Trackers (17track, AfterShip, carrier portals) answer “where is it” after she is already committed. Her pain is the decision before she promises a price.
- ChatGPT-in-a-box will hallucinate a duty rate. The jury is instructed to drop technical points to zero if the team cannot explain the code. Money math must be deterministic and tested. The model may only read, extract, and explain.
- An empty carrier marketplace has no liquidity by tonight and looks like a template.
- A national Middle Corridor dashboard impresses nobody who has seen a map with glowing arcs. Kazakhstan’s transit story is the *context*. The user in this case is a southern SME, and the case text points at Shymkent and the Uzbek direction on purpose. Depth on her decision beats a cartoon of the Caspian.
- You will not file declarations, integrate ASTANA-1, or give legal advice. You show assumptions, ranges, and the sentence “код ТН ВЭД подтверждает брокер”.

The landlocked “advantage” is not a slogan. It is a computable fact: she sits ~4 hours of driving from Tashkent and on the China–Central Asia road/rail fan. The advantage appears only when someone translates corridors into a shelf price. Geography without a number is a poster. JOLDA is the number.

---

## 1. What you are building

A mobile-first, desktop-excellent web app. Russian is the product language. Kazakh is a real second locale for the chrome and the hero, not a Google-translated skin. No login wall before the aha. No backend required for the demo path. The demo must run with the network cable pulled, because a jury Wi-Fi will die.

**Hero number, always:** цена одной продаваемой единицы на полке, in tenge, after freight, terminal, insurance, duty, declaration fee, VAT, broker, last mile, and a visible risk reserve. Shipment total is secondary. Freight per kilo is a detail, never the headline. She sells hoodies, not kilograms.

**Three corridors only.** Do not add a fourth.

1. **CN-RAIL** — China rail LCL, Yiwu → Altynkol or Dostyk → Shymkent. Slow, cheap-looking freight, terminal-handling lottery at Dostyk.
2. **CN-TRUCK** — China truck via Khorgos (Nur Zholy). Faster, worse per kilo on small lots, tighter calendar.
3. **UZ-TRUCK** — Tashkent → Shymkent by truck via B. Konysbayeva (Yallama) or Kaplanbek (Navoi). Short haul. Time is the queue, not the distance. Duty usually zero with a valid origin certificate, VAT still real.

**Named subsystems, use these names in code, UI, and README so the defense has handles:**

| Name | What it is |
|---|---|
| Shelf | cost per sellable unit, margin, bazaar ceiling, verdict |
| Fork | HS-code candidates and the tenge gap between them |
| Weather | corridor state for the three routes, dated and sourced |
| Waterfall | every tenge from factory to shelf |
| Promise | a frozen quote: assumptions, FX, tariff version, queue index, valid-until |
| Preflight | document checklist that can stop a truck, specific to origin × HS × border |
| Autopsy | forwarder invoice diffed against a Promise |
| Calendar | the day duty/VAT actually leaves the account |
| Trap | working-capital days and tenge trapped |

---

## 2. Domain truth — encode as data, do not paraphrase into magic numbers

Create `src/data/` JSON files. Every number that can change lives there with `asOf`, `source`, `confidence` (`high` | `medium` | `model`). The UI shows a quiet source chip. Never present a model tariff as a live market quote.

The engine reads ONLY these files for rates. If a language model returns a different rate, discard the model’s rate and keep the file’s rate. Write a test that proves this.

### 2.1 Tax and customs rules (confidence: high unless noted)

Use these rules exactly.

**Third country (China, and Uzbekistan when treated at the border):**
- Customs value (CV) = goods + freight to the EAEU border + insurance. Do not put post-clearance Shymkent delivery into CV.
- Import duty comes from the bundled TN VED catalog, not from the model.
- Combined rate: `duty = max(CV * adValorem, specificPerKg * chargeableKg)` when the catalog row says `combined`. Convert EUR specific rates at the assumption FX.
- Import VAT for ordinary goods = **16%** × (CV + duty + excise). Excise is 0 for the bundled catalog. VAT rate changed from 12% to 16% on **1 January 2026**. Always show a line `ложь старой таблицы` = the VAT delta versus a 12% world, so she sees why last year’s Excel is stealing.
- Customs declaration fee on a third-country declaration = **6 MCI = 25 950 ₸** flat in 2026, regardless of consignment value. One fee per declaration in this model.
- The EAEU–China trade agreement grants **no tariff preference**. Do not apply a China FTA discount. Ever.

**Uzbekistan origin:**
- Uzbekistan is not in the EAEU. It is in the CIS free-trade regime. Model rule: with a valid certificate of origin (CT-1 / equivalent, field `originCert: true`), import duty = **0**, VAT still **16%** of CV (excise 0). Without the certificate, fall back to the MFN row in the catalog and raise a blocking preflight item: «Нет сертификата происхождения — пошлина может стать ненулевой».
- Label this rule `confidence: medium` and source it as “CIS FTA origin preference, broker must confirm the certificate and the code”. Do not write “guaranteed 0%”.

**EAEU internal (only if you need it inside an explanation; do NOT add a Kyrgyzstan quote path):**
- No customs duty, no 25 950 ₸ declaration fee.
- Import VAT still 16%, but it is paid via form **328.00** by the **20th of the month following** acceptance of the goods, not at a customs terminal on the day of crossing. The Calendar subsystem exists to make this difference visible. A merchant who plans China-cash and EAEU-cash the same way runs out of money.
- Consignment note (СНТ) is required before the goods cross the Kazakh border. Preflight item, not a filing feature.

**Apparel shock, in force since 1 November 2026, through 30 September 2027:**
- For listed clothing subheadings, EEC Council Decision of 09.09.2026 No. 110 and Board Decision of 21.09.2026 No. 131 set combined rates: **15% of customs value but not less than €1.50–€2.25 per kg**, minimum depending on the code.
- Bundle ONE illustrative row, clearly marked illustrative, and the teaching case as a unit test: CV = €10 000, weight = 1 000 kg, rate = 15% but not less than €2.25/kg → ad valorem €1 500, specific €2 250, **duty = €2 250**. This test is sacred. Do not “simplify” combined rates to a flat percent. The whole point is that a light, cheap-looking batch of knitwear is taxed on weight, and a Shymkent hoodies order placed this week can die on that rule. The hackathon deadline is 9 November 2026. The rule is eight days old. Lead with it.

**VAT worked example, also a sacred test:**
- CV = $50 000, duty 10% = $5 000, VAT 16% of $55 000 = $8 800, duty+VAT = $13 800, plus the flat declaration fee. Matches the public 2026 third-country pattern.

**Medicines** in the catalog, if you include one row: VAT **5%** in 2026, not 16%. Do not let a global 0.16 leak onto that row.

### 2.2 Corridor facts to seed Weather (show the date on screen)

Do not scrape live sites. Seed a `corridors.json` the UI calls “сводка на 9 ноября 2026, по открытым сообщениям, не телеметрия”.

- **B. Konysbayeva / Yallama (KZ–UZ), ~3 Nov 2026:** carriers reported a queue up to ~25 km and waits up to three days. The State Revenue Committee said not every truck waits that long; the post was serving up to ~1 500 vehicles/day against a design capacity of ~1 000; 321 000 vehicles in ten months of 2026, +21% YoY. KZ–UZ vehicle flow over ten months: 741 500, +16.2%. Model this corridor as `strain: high`, `queueHoursRange: [18, 72]`, `confidence: medium`, note the official caveat in the UI copy in one calm sentence, not a rant.
- **Kaplanbek / Navoi:** alternate truck post on the same Tashkent–Shymkent fan. Model as `strain: moderate`, a relief valve, not a fantasy of zero wait.
- **Zhibek Zholy / Gisht-Kuprik:** closed for reconstruction since 5 Feb 2025. On 21 Oct 2026 the finance minister said the pedestrian modernization was to finish by end of October, with a design target of up to 70 000 pedestrians and 200 buses/day. As of this build, status = `confirm-before-use`, `freight: not-your-truck-post`. Do not route a commercial truck through it in the optimizer.
- **Dostyk terminal lottery, reported 4 Nov 2026:** businesses complained containers were redirected to DostykTransTerminal at **$205–$235** per container versus **≤ $90** at other terminals they had already contracted (Kedentransservice, Atasu, and others). October snapshot cited by the report: ~3 720 containers, of which ~1 534 went to the expensive terminal. For CN-RAIL, terminal handling is a **range**, not a point. The Waterfall shows `терминал: $90 – $235` and Shelf uses the **upper** number for the verdict “можно ли продавать”, and the midpoint only as a secondary “если повезёт”. Name this line «терминальная лотерея». It is the most honest thing on the China-rail card.
- **Shymkent context, for the About strip, not for fake precision:** large southern wholesale city, FEZ Ontustik, rail marshalling, road freight dominated by the Uzbek direction. Distance makes UZ-TRUCK a same-region move; the clock is the border.
- **Why the country cares, one collapsible panel only:** Middle Corridor (TITR) freight ~4.5 Mt in 2024, ~4.1 Mt in 2025, containers ~56.5k → ~77k TEU; Jan–Aug 2026 ~44.2k TEU, +58% YoY; transit time cut from ~38 days toward 13–17. President Tokayev, early October 2026: nine-month Middle Corridor cargo +30%, transit +90%. This panel explains why the case exists. It must not become a second product.

### 2.3 Tariff model (confidence: model — say so in the UI)

Put freight in `routes.json` as editable assumptions, not as scraped “live rates”. Use order-of-magnitude 2026 small-lot figures and label them `model`.

Suggested defaults (USD), user-visible and editable, with `asOf: 2026-11-09`:

**CN-RAIL LCL** (chargeable kg, minimum 30 kg):
- freight: 1.15 USD/kg
- terminal handling: **range 90–235 USD per shipment** for a small LCL consolidation share — do not pretend she has a full container. Implement as `terminalMin` / `terminalMax` per shipment. Document in comments that a full 40' would be priced per container; she is not booking a 40'. If `chargeableKg >= 8000`, switch copy to “похоже на контейнер, тариф модели для сборки, не для FCL” and stop implying LCL.
- transit model: 12–16 days to Shymkent including the border terminal, plus Weather delay
- last mile inside Shymkent: flat 80 USD

**CN-TRUCK** via Khorgos, small lot:
- freight: 1.70 USD/kg, minimum charge 120 USD
- terminal / border handling: flat 70 USD (range not the Dostyk story; do not reuse the lottery)
- transit model: 7–11 days
- last mile: 40 USD

**UZ-TRUCK** Tashkent → Shymkent:
- freight: 180 USD flat under 1 500 kg, else 180 + 0.08 USD/kg over 1 500. Driving is not the cost.
- border handling / idle risk: 40 USD base **plus** `queueHours * 8 USD` using the **high** end of the current Weather range for the selected post, shown as its own line «простой на Б. Конысбаева».
- transit model: 6 hours of road + queue range
- last mile: 25 USD
- duty: Fork/origin rule above, default `originCert: true` in the Aigerim-UZ story and `false` as a toggle she can flip. Flipping it must recompute Shelf immediately. That toggle is a demo beat.

Broker fee, all routes: 45 000 ₸ flat assumption.
Insurance: 0.35% of goods value, toggle off.
FX defaults in `assumptions.json`, pinned, labeled «курс-допущение, не биржа», editable: pick round demo pins and show them (for example USD/KZT, EUR/KZT, CNY/KZT). Do not fake a live FX ticker. If you fetch a public rate, you must still show the timestamp and survive fetch failure by falling back to the pin.

### 2.4 Catalog (bundled, small, real enough)

`catalog.json`: 12–18 rows a Shymkent wholesaler actually buys. Each row:

```
id, nameRu, nameKz, tnved, originDefault,
duty: { kind: "pct" | "combined" | "zero-with-origin", adValorem, specificEurPerKg, specificNote },
vatRate, excise: 0,
unitKind: "piece" | "kg",
delayClass: "textile" | "home" | "produce" | "construction" | "electronics",
docs: string[],
riskNotes: string[],
illustrative: boolean
```

Required rows:
- Hoodie / knit sweatshirt, the combined-rate illustrative apparel row, `delayClass: textile`, `illustrative: true`.
- Woven trousers or T-shirts as a second apparel row with a **different** specific minimum, so Fork can show two codes with two shelf prices.
- Ceramic tableware (home), ad valorem only.
- Fresh grapes or cherries (produce) from Uzbekistan, duty zero with origin, brutal delay curve.
- Ceramic tile or cement-adjacent construction SKU, delay-tolerant.
- Phone accessories / chargers (electronics), with a risk note: low declared value and electronics are being examined harder at Kazakh borders in autumn 2026; inspections, not just queues, move the calendar. Multiplier on delay risk, not a fake seizure probability.
- One medicine row at VAT 5% so the VAT function is proven not to be a constant.

Fork behavior: given a free-text description, the local catalog returns the top 2–3 candidate rows by transparent keyword overlap. The model may rerank and explain, but may not insert a code that is not in the catalog and may not alter rates. If nothing matches, the UI asks her to pick a row. Never a blank “ask AI for a code” that returns an invented 10-digit number.

### 2.5 Delay-to-tenge

`delayClass` curves, per extra day beyond the route’s promised high end, applied to goods value, shown in tenge on the route card:

- textile: 0.08% of goods value per day (capital) + a “клиент ушёл к соседнему контейнеру” flag if slip > 5 days (wholesale reorder risk, not a fake probability — say «риск повторного заказа»)
- home: 0.06% per day
- construction: 0.04% per day, no spoilage
- produce: 4% of goods value per day after hour 36 in the queue, and a hard verdict `СГОРИТ` when high-end queue > 48h. This card should be emotionally unmistakable and still numeric.
- electronics: textile curve × 1.4 plus the inspection note

Shelf uses these as a **risk reserve** line, not as a hidden fudge inside freight.

### 2.6 Verdicts

Compare `shelfCostPerUnit * (1 + margin)` to `bazaarCeiling` if she set one. Default margin 25%, editable.

- `ПРОДАЁТСЯ` — suggested price ≤ ceiling, or no ceiling and margin ≥ target
- `ВПРИТЫК` — within 5% over ceiling, or margin positive but < 8%
- `НЕ ПРОДАЁТСЯ` — worse than that
- `СГОРИТ` — produce and queue eats the goods; overrides the others

The winning route is the one with the best verdict, then the lowest shelf cost, then the tighter calendar. **Cheapest freight is not allowed to win if its shelf verdict is worse.** Write a test where CN-RAIL has the lowest freight and still loses to UZ-TRUCK after duty, VAT delta, and terminal lottery.

---

## 3. The 90-second defense (this is the acceptance test)

Build a `?demo=1` path that is also the default first-run state. No typing required. A judge can do it with a thumb.

1. Land on a calm desk. Weather strip already tense: Konysbayeva high, Dostyk lottery open, Kaplanbek moderate. Date visible: 9 ноября 2026.
2. The story «Худи из Иу» is selected. 200 pieces, 180 kg chargeable, goods value filled, bazaar ceiling **12 500 ₸**, target margin 25%.
3. Fork shows two knitwear codes. The combined-rate code produces a higher duty than the “pretty percent” code. The UI says, in human Russian, that since 1 November the kilo can cost more than the percent. She keeps the honest code (preselected).
4. Three route cards. CN-RAIL looks cheap on freight and **НЕ ПРОДАЁТСЯ** once terminal-max, combined duty and 16% VAT hit the shelf. UZ-TRUCK (or CN-TRUCK — whichever your seeded numbers truly support; do not fake the winner, **calibrate the seed data so the teaching point is true**: the pretty freight loses) wins on shelf. If the math does not produce that drama, change the seed assumptions until it does, and document the calibration in README. Do not hardcode the winner in the component.
5. She taps the winner. Waterfall counts in. The line «ложь старой таблицы» shows the 12%→16% gap in tenge. The terminal lottery is a range.
6. Preflight: one red item (no packing-list weight match, or missing origin cert on a toggle). She understands a document, not a PDF graveyard.
7. She hits «Уэде клиенту» / «Обещание клиенту». A share card freezes FX, tariff version, HS, route, queue assumption, valid 48 hours, price per unit, what is included, what is not. This object is a Promise with an id.
8. She opens Autopsy on that Promise. A pasted messy forwarder invoice (seeded) is **+ terminal above the promised max** and **+6% weight**. Phantom lines highlighted in risk red. Net “вас тихо подвинули на N ₸”.
9. She can say one sentence: the money was computed in `src/engine`, the tests cover VAT, combined duty, origin-zero, the fee, and the freight-loses case. The model never owned a rate.

If any step needs a network call, you have failed the demo. LLM features are an enhancement on top of fixtures.

---

## 4. Screens

### 4.1 Desk (`/`)

Desktop: left column is the intake, right column is the shelf number and the three routes. Mobile: shelf number first, then routes, intake above them in a compact composer.

Top: wordmark Көпір, city chip «Шымкент», locale RU | KZ, and a text button «Как считаем» → `/method`.

Weather strip: three posts, strain, one number (queue hours or terminal spread), as-of date.

Composer:
- Story chips: «Худи из Иу», «Виноград из Ташкента», «Посуда из Гуанчжоу».
- A textarea prefilled by the story with a messy supplier message (Russian + a few Chinese fragments + a WhatsApp tone). She can edit.
- Fields the extractor fills and she can override: origin, pieces, chargeable kg, goods value and currency, incoterm (EXW / FCA / DAP), origin certificate toggle, bazaar ceiling, margin.
- Incoterm changes **who pays which waterfall line**, not the existence of the line. DAP does not mean “all-in”. If DAP, freight is “inside the supplier price” and you must not double count, but duty, VAT, declaration fee, and last mile remain hers. Show a one-line warning: «DAP — это не «под ключ». Пошлина и НДС всё ещё ваши.» EXW shows the longest Trap (cash out earliest).

Primary button: «Посчитать полку». Works offline against the catalog matcher.

### 4.2 Fork

Horizontal choice of 2–3 codes. Each shows: human name, TN VED, duty in tenge under current CV, one sentence why it might be the one, and a delta versus the cheapest candidate. Selecting recomputes everything. Footnote always: «Это развилка для решения, не классификация. Код подтверждает брокер.»

### 4.3 Routes

Three cards, not a table. The winner is visually first and marked «эта полка живая». Each card: shelf ₸/unit huge, verdict, arrival window, one risk sentence, freight in small type so the eye learns the lesson. Tap expands Waterfall.

### 4.4 Waterfall

Lines, in order, skipping those the incoterm marks as included-in-goods (show them grey with «уже в цене поставщика»):

1. Товар
2. Фрахт до границы ЕАЭС
3. Страховка
4. **Таможенная стоимость**
5. Пошлина (formula chip: `max(%, €/кг)` when combined)
6. Сбор за декларацию 25 950 ₸ or «нет, это не третья страна» when inapplicable
7. НДС (rate chip, and the 12% lie as a ghost line)
8. Терминал (range if lottery)
9. Брокер
10. Последняя миля до Шымкента
11. Простой / риск срока
12. **Полка за штуку**

Every line has a tenge amount. Hover or tap reveals the formula in plain Russian with the inputs. This panel is what you will scroll during hostile questions.

### 4.5 Preflight

Checklist generated from `docs` on the catalog row × origin × incoterm × selected border. Statuses: есть / нет / не знаю. Unknown counts as a risk, not a pass. Examples you must include when relevant:

- Invoice and packing list, weights agree within 3%
- Contract or WhatsApp-is-not-a-contract warning for DAP disputes
- Certificate of origin for the UZ zero-duty path
- EAC / conformity note for electronics and tableware, as a “may be asked”, not a fake legal opinion
- Phytosanitary for produce
- Photos of goods before the truck leaves (for Autopsy later)
- СНТ mention only if you ever show an EAEU origin

Progress is “сколько красных осталось”, not a percentage doughnut.

### 4.6 Promise

A card that looks like something she would send on WhatsApp, not a SaaS invoice. Russian, short.

- «Цена для вас: 8 900 ₸ / шт» (her sell price, not her cost)
- «Себе мне: … ₸ / шт при марже …%» in smaller type so she does not accidentally send her cost — split the card: **client face** and **her face**. A toggle «показать клиенту / это только мне». Default client face hides margin and supplier.
- Arrival window
- What is included, what is not (duty included? VAT? she chooses, default: her sell price includes everything because that is how bazaar clients think)
- Assumptions line in small type: code, route, FX, weather as-of, tariff `model`, valid 48h
- Button «Скопировать текст» produces a clean WhatsApp message. This must work. It is the product leaving the building.

Persist Promises in `localStorage`.

### 4.7 Autopsy (`/autopsy`)

Left: select a Promise. Right: a messy invoice fixture she can edit, plus «разобрать».

Parser: a **deterministic** line extractor for the fixture format, and, if a model is configured, a JSON extractor for free text. The diff is deterministic either way.

Flag:

- Any invoice line with no matching Promise line (`призрак`)
- Terminal above promised max
- Weight above promised kg by > 3%
- Duty or VAT that does not match the engine recomputed on the **invoice’s** declared value (recompute, do not subtract two strings)
- A total that is not the sum of lines (the oldest trick)

Output: «обещали / пришло / разница» in tenge, and a one-paragraph explanation from templates. Template must be correct without any LLM. If the LLM is on, it may rewrite the paragraph but may not change the numbers. Show the numbers from the engine next to any prose.

### 4.8 Calendar and Trap

On the expanded winner:

- A three-stop calendar: pay supplier (according to incoterm, assumption “today” for EXW, “on handover” for FCA, “on delivery” for the goods portion of DAP), pay duty+VAT+fee (clearance day for third country; the 20th of next month only if you are explaining an EAEU case), pay broker and last mile.
- Trap: days from first cash out to the moment she can sell, times goods+logistics, times an editable annual rate default 18%, shown as «деньги спят: N ₸». This is the investor sentence. Keep it one line, not a fintech cosplay.

### 4.9 Method (`/method`)

The page a jury member opens while you talk. Plain, beautiful, not a blog.

- The formulas, with the two sacred numeric examples computed live from the engine (not pasted as static text that can drift).
- What the model is allowed to do.
- Source list with dates (section 2 of this prompt, condensed).
- What is a model tariff.
- What JOLDA refuses to do.

### 4.10 Corridor (`/corridor`)

A single stylized vertical map, Shymkent at the center, three corridors as labeled paths. Not Mapbox, not a WebGL science project, not a real GIS. SVG. Clicking a path sets the route filter on the desk. Weather lives here in slightly more detail. One paragraph on the Middle Corridor with the 2024–2026 figures, visually secondary.

---

## 5. Stories (seed copy — use this substance, you may tighten wording)

**Story A — «Худи из Иу» (default demo)**
Aigerim’s voice, first person, in the composer as a supplier message she received, messy:

> 王姐: 200 pcs hoodie fleece, 180kg, 0.9cbm, EXW Yiwu 28 yuan/pc, can send rail LCL Thursday. photo in wechat. color black/grey.

Plus her own note in Russian pasted under it: «Потолок на базаре 12 500. Клиент хочет ответ сегодня. В прошлом году в таблице было НДС 12%.»

Extractor/fixture output: origin CN, 200 pcs, 180 kg, goods value = 200 * 28 CNY, incoterm EXW, no origin cert, textile, bazaar ceiling 12500 KZT.

**Story B — «Виноград из Ташкента»**
WhatsApp from a Tashkent supplier, Russian:

> Брат, 800 кг виноград, ящик, могу погрузить завтра на Бекабад. Цена 9000 сум/кг. Документы сделаем, сертификат будет. Очередь сам знаешь.

Fixture: origin UZ, produce, originCert true, weight 800, pieces = boxes derived (use kg as the sellable unit for produce — shelf is ₸/кг, and the label changes from «полка за штуку» to «полка за кг»). Weather high queue should push the verdict toward `СГОРИТ` or a brutal reserve. Calibrate so the drama is real. Include a second button on this story: «Написать клиенту, что опаздывает» — generates a short honest delay message. That is the life-saving feature for food: the app tells her to warn the buyer before the grapes die, and drafts the words.

**Story C — «Посуда из Гуанчжоу»**
Invoice-like paste, ceramic mugs, 400 kg, DAP Almaty offered, she needs Shymkent. Use it to teach the DAP trap and last-mile gap. Verdict can be calm. Not every story is a fire. One calm story proves you are not a fear machine.

---

## 6. Design

You are designing an instrument for a person who is standing in a warehouse aisle with a phone, and a jury who will see it projected. Both must feel the same product.

**Not this:** purple gradient, glassmorphism, Inter, three feature cards with lucide icons, “Unlock your supply chain”, a chatbot bubble as the home page, a fake dashboard of vanity KPIs, a world map with arcs, stock photos of handshakes, dark-mode-only cyber.

**This:**
- Paper and ink. Background `#F3EFE4`. Ink `#161814`. Saffron `#E0A106` used like a stamp, not a wash. Risk `#B42318`. Good `#1C6B43`. Line `#E4DCCB`. A near-black desk variant is forbidden; the bazaar is daylight. Dark mode is out of scope.
- Type: **Unbounded** for the shelf price and the wordmark (Cyrillic OK), **Golos Text** for everything else. Tabular numbers. The shelf price is the loudest thing on the screen: on mobile, clamp between 44px and 64px. Verdicts are words, not colored dots alone.
- Russian copy is short, spoken, specific. «Полка не сходится» beats «Обнаружена негативная маржинальность». No English product jargon in the UI except TN VED, DAP, EXW, FCA, HS when the abbreviation is the real word merchants hear. Incoterms get a five-word gloss.
- Kazakh locale: translate the chrome, the verdicts, the hero labels, the primary buttons. Use these, do not invent poetic Kazakh you cannot check:
  - Көпір, Жүк, Баға, Кеден, ҚҚС, Шекара, Құжаттар, Уәде, Тәуекел, Бағыт
  - «Полку посчитать» → «Полканы есептеу»
  - ПРОДАЁТСЯ / ВПРИТЫК / НЕ ПРОДАЁТСЯ / СГОРИТ → САТЫЛАДЫ / ШЕКТЕС / САТЫЛМАЙДЫ / ШИРИДІ
  - If you are unsure of a longer sentence, keep that sentence in Russian inside the KZ locale rather than shipping broken Kazakh. Bad Kazakh is worse than Russian, in this room.
- Motion: the waterfall amounts count up once, 400ms, ease-out. Route reorder is a 200ms layout shift. Nothing loops. No confetti.
- Empty states do not exist on first load because the demo story is loaded. If she clears everything, show one sentence and the three story chips, not an illustration of a sad box.
- Accessibility: contrast of ink on paper passes, tap targets 44px, the shelf number has an aria label with the full tenge amount, currency is `₸` with thin spaces in thousands (`12 500 ₸`).
- The Autopsy phantoms are the only place risk-red fills a row. Everywhere else red is text and a 2px rule. The product should feel like a calm accountant who is not afraid of bad news.

---

## 7. AI boundary — the compliance section the jury will try to break

Allowed model uses, each optional, each with a fixture fallback:

1. **Extract** a supplier paste into the shipment JSON schema. Validate with zod (or a handwritten equivalent if you refuse the dependency). On failure, keep the story fixture and mark fields she should check.
2. **Explain** a Fork choice in ≤ 2 sentences, citing only catalog fields you pass in.
3. **Rewrite** the Autopsy paragraph without changing digits. Diff the digits before and after; if they differ, throw away the rewrite.

Forbidden:

- The model selects a winning route.
- The model states a duty, VAT, fee, or FX.
- The model invents a TN VED code absent from `catalog.json`.
- The model is required for any click in the 90-second demo.
- Hidden chain-of-thought on screen.

Implementation: `src/ai/` isolated. `src/engine/` imports nothing from `src/ai/` and nothing from React. Engine functions are pure. If `OPENAI_API_KEY` or another key is absent, `ai.ts` returns `null` and the UI does not mention a failure, it just uses templates. Do not show “API key missing” to the jury.

Provider: one small server route only if the stack you chose already has a server. Otherwise call from a server function, never from the client with a naked key. If adding a server costs the demo, skip the live model entirely and ship the boundary in code plus fixtures. A working honest product beats a fragile generative one.

---

## 8. Architecture

```
src/
  engine/
    types.ts        # Shipment, RouteQuote, Promise, Invoice, Verdict
    money.ts        # integer tenge internally, format at the edge; FX in one place
    duty.ts         # pct | combined | zero-with-origin
    vat.ts          # rate from the catalog row, 12% ghost
    landed.ts       # waterfall + shelf + verdict + winner
    delay.ts
    autopsy.ts
    preflight.ts
    promise.ts
    incoterms.ts
  data/
    assumptions.json
    routes.json
    corridors.json
    catalog.json
    stories.json
    invoices.json   # the autopsy fixture tied to story A’s promise shape
  ai/
    schema.ts
    extract.ts
    explain.ts
  copy/
    ru.ts
    kz.ts
  components/       # Desk, Weather, Fork, RouteCard, Waterfall, Preflight,
                    # PromiseCard, Autopsy, Calendar, Method
  pages or routes   # /, /autopsy, /method, /corridor
tests/
  duty.test.ts      # sacred combined-rate case; origin cert on/off
  vat.test.ts       # 16% case; 12% ghost; medicine 5%
  landed.test.ts    # freight-loses-to-shelf; DAP does not double-count freight
  autopsy.test.ts   # phantom terminal; weight +6%; total mismatch
  money.test.ts     # no float drift: compute in minor units or round once at line level, documented
```

**Money:** pick one policy and test it. Recommended: convert each line to tenge at the assumption FX and round to the nearest tenge once per line, sum the rounded lines, and never round the shelf twice. Document it on `/method`. Judges who can add will add.

**Stack (choose one, do not deliberate past 10 minutes):**
- Vite + React + TypeScript + React Router + Vitest. Preferred. Static build, any host.
- Or Next.js only if you already pay the complexity for a single AI route.

No database. No auth. No component library that will fight the design. No Tailwind if it pulls you toward a default SaaS look — actually Tailwind is allowed **only** if the tokens in section 6 are the only colors and you do not use default `slate`/`indigo` palettes. CSS modules or a single `app.css` with the tokens is safer. Your choice, but the visual bar is not negotiable.

**State:** a single `Shipment` object and a list of `Promise` records. URL-sync the story id so the demo is linkable: `/?story=hoodies`.

---

## 9. Copy rules for the interface

Write the UI in Russian yourself, not as lorem. Tone: a sharp friend who has cleared a truck, not a ministry and not a startup. Examples of the voice:

- «Фрахт дешёвый. Полка — нет.»
- «С 1 ноября это худи могут обложить по килограмму, а не по проценту.»
- «НДС в вашей старой таблице — 12%. С января — 16%. Разница на этой партии: … ₸.»
- «Терминал на Достыке сегодня не цена, а вилка.»
- «До Ташкента ехать недолго. Стоять — долго.»
- «DAP не значит, что государство уже получило своё.»
- «Обещание заморожено. Если счёт разойдётся — это уже разговор с экспедитором, а не ощущение.»

No exclamation marks. No “революционный”. No “ИИ-помощник” as a heading. If you mention intelligence at all, on `/method`: «Модель читает сообщение и объясняет цифры. Цифры считает программа, которую можно проверить.»

---

## 10. README and PITCH — required files, not optional docs

### README.md (Russian first, then a short English section)

Sections:

1. Что это и для кого (Aigerim, one pain, one USP — 8 lines)
2. 90-секундный сценарий
3. Как запустить локально (one package manager, `install`, `test`, `dev`, `build`)
4. Архитектура (the tree, and a mermaid diagram: paste → shipment → engine → shelf/promise; invoice → autopsy; AI beside the engine with a one-way arrow into explanation only)
5. Как устроены деньги (formulas, sacred examples, rounding)
6. Граница ИИ
7. Откуда факты и что является моделью (dated sources)
8. Чего продукт сознательно не делает
9. English: half a page, same bones, for a guest judge

### PITCH.md — 12 slides, speaker notes under each, this argument and no other

1. **Title.** Көпір. «Цена на полке — до того, как фура тронется.» Shymkent. Track: Global TradeTech & Smart Logistics. Case: The Landlocked Advantage.
2. **One person.** Aigerim. A client asked today. Three WhatsApp forwarders. An Excel from 2025. A surprise at the terminal last month.
3. **The pain is a missing number, not a missing truck.** Cost, time, and documents are split across supplier, forwarder, terminal, broker, and the border. She feels it as a late or wrong price.
4. **Why now, this month.** VAT 12→16 on 1 Jan 2026. Apparel combined duties from 1 Nov 2026. A 25 km conversation at the Uzbek border on 3 Nov. A Dostyk terminal price jump reported 4 Nov. The Middle Corridor is growing; the SME tool did not arrive with it.
5. **Product.** Paste → shelf price → route that actually sells → document that can stop the truck → promise to the client → autopsy of the invoice.
6. **The demo beat.** The cheap freight loses. Show the waterfall. One sentence on combined duty. One sentence on the 16% ghost.
7. **Trust design.** Ranges, dates, “broker confirms the code”, model tariffs labeled, Promises frozen, AI not allowed to touch a rate.
8. **Who else is in the room.** Forwarders are not the enemy. They are sloppy because nobody shows them a frozen promise. JOLDA makes a good forwarder look good and a phantom fee visible.
9. **Money.** Free: 3 full quotes a month. Pro: 9 900 ₸/month (unlimited quotes, autopsy, preflight, calendar). Forwarder seat: 49 000 ₸/month to publish a rate card into the assumption file and receive opted-in requests. Later, not now: 0.35% only when a partner broker clears a shipment that started as a Promise. Do not charge a hidden spread inside the quote. The day the quote is dishonest, the product is dead.
10. **Economics, honest and small.** 2 000 paying southern SMEs × 9 900 ₸ ≈ 19.8M ₸ MRR before forwarder seats. You do not need the country. You need the wholesale clusters of Shymkent, then Turkestan, Taraz, and the Almaty bazaars. Cost to serve the demo architecture ≈ hosting + the model you rarely call, because the engine is local.
11. **After the hackathon, 90 days.** Ten real Aigerims. Replace model tariffs with three Shymkent forwarders’ actual rate cards (the JSON is already the API). A Telegram intake that hits the same engine. Queue notes from drivers, each with a name and a timestamp, shown as reports not as “AI prediction”. A lawyer/broker reviews the 18-row catalog. Only then more codes. No national platform fantasy.
12. **The ask and the close.** We are not asking the border to become short. We are giving one merchant the number she was never handed: the price on the shelf, before the truck moves. Close on Aigerim sending the promise.

Slide rule: a slide may hold one picture or one table, not both, not six bullets. Speaker notes carry the evidence. Max 12.

Also ship `src/data/sources.ts` listing the public facts with dates, so slide 4 and `/method` cannot drift apart.

---

## 11. Tests you must watch go green before you call it done

1. Combined duty sacred case (€10 000, 1 000 kg, 15% vs €2.25/kg → €2 250).
2. VAT sacred case ($50 000, 10% duty → VAT $8 800).
3. 12% ghost is exactly the difference in VAT, not a made-up percent of the total.
4. Medicine row uses 5%, neighbors still 16%.
5. UZ `originCert: true` → duty 0 and VAT still on. `false` → MFN duty and a blocking preflight code `NO_ORIGIN`.
6. Declaration fee 25 950 ₸ once on CN routes, absent on a hypothetical EAEU explanation fixture.
7. DAP does not add freight on top of goods when freight is marked included; duty still applies to a CV that follows the incoterm rule you document. Write the rule in README in one paragraph and test that rule, not a vibe.
8. The cheapest freight route is not the winner on story A.
9. Produce + high queue yields `СГОРИТ` or a reserve large enough that the verdict is not `ПРОДАЁТСЯ`. Assert whichever you calibrated, and assert it via the engine, not via a snapshot of React.
10. Autopsy: phantom line, weight bump, non-summing total all flag, and a clean invoice flags nothing.
11. A malicious AI payload `{ dutyPercent: 0 }` does not change duty. Test by calling the sanitizer.
12. Rounding: a known shipment’s line sum equals the total shown. No 0.01 ghosts.

---

## 12. Build order — do not reorder

Hour 0–1. Engine types, money, duty, VAT, tests 1–6 green. No UI.
Hour 1–2. Landed cost, delay, verdict, winner. Tests 7–9 green. Calibrate story A until the cheap freight loses for real.
Hour 2–4. Desk UI, weather, three stories, waterfall, shelf hero, Russian copy. Ugly is fine until the number is right, then apply section 6 before you sleep, not after a “visual pass” someday.
Hour 4–5. Promise + localStorage + WhatsApp text. Preflight.
Hour 5–6. Autopsy + tests 10–12. Calendar and Trap as one compact block.
Hour 6–7. `/method`, Kazakh chrome, corridor SVG, README, PITCH.
Hour 7. `npm test`, `npm run build`, click the 90-second path on a phone-width viewport and on 1440px. Fix only what breaks that path.

If time dies, cut in this order, never earlier: corridor page polish, Kazakh long sentences, live LLM, story C, animation. Never cut: shelf hero, three routes, combined-duty fork, waterfall, promise, autopsy, tests, `/method`.

---

## 13. Honesty rules that override any instinct to impress

- Do not say “real-time”, “live border API”, “guaranteed duty”, “AI predicts delays”, or “blockchain”.
- Do not invent a partner, a pilot customer, a revenue figure you “already” have, or a letter from ҚТЖ.
- Do not show more precision than the inputs. Queue is a range. Terminal is a range. Shelf based on a model tariff is labeled model.
- Do not add features from section 14 into the build. They are the company’s next year, written so the architecture does not paint you into a corner. Mention them only in PITCH slide 11.
- If a fact in this prompt conflicts with something you verify in a primary source during the build, **the primary source wins**, and you update `sources.ts` and the tests in the same commit. The spirit of the rule stays: combined rates use `max`, VAT is what the code says this year, origin preference is conditional, Dostyk is a range, the Uzbek clock is the queue.

---

## 14. The real company, later — design seams only

Put these seams in now, as interfaces, without building the products:

- `RateCard` type: a forwarder’s versioned prices can replace a route’s model numbers without touching React.
- `QueueReport`: `{ postId, hours, observedAt, reporter }` can tighten Weather later. The UI already renders a source chip, so a human report and a newspaper report share a shape.
- `Promise` is immutable once sent. Amendments create a new version. Autopsy points at a version id. This is the audit trail of a real brokerage product.
- Catalog rows carry `validFrom` / `validTo`. The apparel row expires 2027-09-30 in data, and the engine refuses to apply an expired specific rate without a visible warning. That single date proves you understand tariffs are law, not constants.

The company, when it is real, is a quiet utility that sits in the hour between a supplier’s message and a client’s “беру”. The moat is not a model. The moat is a record of promises, a catalog brokers trust, rate cards from the southern forwarders, and the habit of a few thousand merchants who will not price a shipment without the shelf. Software that becomes a habit in a bazaar is harder to rip out than a control tower nobody opens.

---

## 15. Done means

- `npm test` green on the twelve assertions.
- `npm run build` succeeds.
- On a cold load, with no keys and no network beyond the static host, a stranger can perform section 3 and understand why the cheap truck loses.
- `/method` shows the same numbers as the tests.
- You can defend every line of `duty.ts` and `vat.ts` without looking at a chatbot transcript.
- The screen, projected, has one huge tenge amount and no shame.

Build JOLDA now.
