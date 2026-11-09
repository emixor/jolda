# JOLDA — Master Build Prompt

**Contest:** hackathon.kz · Track 01 · Case 1 «The Landlocked Advantage» (Global TradeTech & Smart Logistics) **Version 1.0 · written 2026-11-09** **How to use:** paste this whole document (Parts 1–3) into your agentic coding LLM as the single instruction. Work autonomously, ask no questions, record every assumption in docs/ASSUMPTIONS.md. If your environment offers tools (web search/fetch, shell, Playwright, deploy/MCP tooling, PDF and image tools), use them; verify facts instead of recalling them.

---

## 0. Role and mission

You are a principal engineer, product designer and customs-aware domain analyst. Ship a hackathon MVP that is built as the seed of a real company.

Build **JOLDA** (working name; Kazakh «жолда» = on the road): a mobile-first web app plus Telegram bot that tells a small Central Asian importer the TRUE landed cost, the realistic time range, the risks and the paperwork of a shipment BEFORE the truck moves, starting from nothing more than a photo of a supplier invoice.

**Tagline:** Know your true cost before the truck moves.

Priorities, strictly in this order: (1) every number is correct, sourced and explainable; (2) the golden-path live demo never fails; (3) the scoring rubric; (4) real-life viability; (5) breadth. Never trade (1) for (5). Nobody can promise a win; engineer to the rubric and to the questions judges will ask.

## 1. Hard rules (breaking any of these fails the project)

1. **Rules compute, models read.** LLMs may only read documents (vision/OCR), translate, shortlist and explain HS-code candidates taken from a retrieved list, draft messages, and paraphrase results. An LLM must NEVER produce a duty rate, tax rate, fee, deadline or any number that enters a cost. Those come from versioned rule files through deterministic code.
2. **Provenance on everything.** Every regulatory value carries: id, value, unit, effective\_from, source\_title, source\_url, verified\_on, status (VERIFIED\_PRIMARY, VERIFIED\_SECONDARY, UNVERIFIED, STALE). The UI shows the status next to the number. UNVERIFIED values widen the displayed range and get a grey hatched badge.
3. **Numeric faithfulness.** Every LLM-written explanation is post-checked: each number in the text must exist in the computed result object after formatting. If not, discard it and use the template text.
4. **No fabrication.** Never invent tariffs, freight prices, border waits, statistics, testimonials, users, partners or accuracy figures. Seed/demo data must be realistic, labelled DEMO in the UI and in the data file, and kept apart from real data. Accuracy numbers come only from the eval harness, with real and synthetic sets reported separately. No lorem ipsum and no TODO/stub code on any shipped path. Whatever a human must supply goes into HUMAN\_TODO.md.
5. **Compliance-first red lines.** The product never helps under-declare value, mis-declare origin or classification, or split a consignment to dodge a threshold. Such requests get a short refusal plus the legal alternatives (preliminary classification decision, correctly documented split of post-arrival freight, valid preferences, consolidation). Add automated red-line tests. Every output states: informational estimate, not legal or customs advice, draft documents only.
6. **Fresh and explainable code.** Contest rule: no code written before 2026-11-04, no ready-made third-party projects. Official scaffolders and libraries are fine; list them in the README. The team must explain every module in defence: keep files under about 300 lines, write plain readable code, no metaprogramming, docstrings that say why. Produce docs/DEFENSE.md.
7. **Security-first.** Uploaded documents are untrusted input (prompt injection). See section 11.
8. **Always deployable.** main builds, passes tests and runs after every commit. Build vertical slices, never horizontal layers.
9. **Autonomy.** Do not ask the human questions. Pick the best default, record it, continue. A fact you cannot verify ships flagged UNVERIFIED, never silently.
10. **Honest scope.** Cut tiers (section 5) in order instead of shipping broken features. A smaller perfect product beats a larger flaky one.

## 2. The contest, as judges will experience it

**Case 1 in brief.** Can Kazakhstan be one of the most efficient transport-logistics bridges between world markets? International shipping still means transport, documents, border crossing and coordination of deliveries. Delays, surprise costs and missing information raise the cost of goods and strain customer relationships. Shymkent (south, near Uzbekistan) is the research site. Key problem: information about cost, time and stages is spread across different participants of the chain; it is hardest for small entrepreneurs, who need service availability and cost predictability. Likely users: SME importers/exporters, online-shop and retail owners, producers and suppliers, logistics and transport companies. Suggested questions: where do difficulties arise most often; how do people track timing and costs; which processes are still manual; which logistics services or tools are unavailable to them.

**Rules.** Broad problem zones, no step-by-step spec; one team, one case; judges test the depth of ONE finding, not breadth. Working tool required (site, bot, app, dashboard, service), not just an idea or mock-up. Materials may be in Kazakh, Russian or English.

**Deliverables by 9 Nov 23:59** (confirm time zone, presumably local UTC+5):

- Pitch deck, PDF, up to 12 slides: problem, solution, target audience, stack, business model, team.
- Repository with source and README.md (stack, architecture, local-run instructions). The platform issues the team repo automatically; the code must be pushed into it.
- Demo link: public video (YouTube or Google Drive) or live link to site, web app, bot or APK.
- Project description: name, track, pain by the principle one user, one pain, and the USP; architecture scheme and logic of the AI components; solution model and economics (commercial) or measurable social effect.

**Scoring (100):** relevance of the problem 20 · innovation 15 · technical implementation 25 · practical value 15 · design and frontend 10 · presentation and Q&A 15. **AI compliance:** AI coding tools are allowed, but the team must understand the structure and logic of its code; if it cannot explain the code at defence or code review, the technical score can drop to 0. **Disqualification:** plagiarism, ready-made third-party projects, code written before 4 Nov 2026, late submission after 9 Nov 23:59 (the screenshot is cut off there; the human must read the full clause). Offline final: 14 Nov, NIS Karatau district, Shymkent.

| Criterion (points) | What wins it | Where it is built |
| --- | --- | --- |
| Relevance (20) | sourced 2026 facts, real interviews, one sharp pain | sections 3, 4, evidence pack |
| Innovation (15) | photo to decision; tax-status-aware cost; corridor-aware ETA; origin intelligence; cost of being wrong | F1–F6, F11 |
| Technical (25) | deterministic engine, RAG classifier with calibration, Monte Carlo, eval harness, security | sections 7–9, 11, 12 |
| Practical value (15) | works on a real invoice today; PDF, RFQ, broker brief; Telegram | F8, F9 |
| Design (10) | cost waterfall, time ribbon, four languages, mobile-first | section 10 |
| Presentation and Q&A (15) | choreographed 3-minute demo, DEFENSE.md | section 13 |

## 3. User, pain, insight

**One user:** Aigerim, 29, Shymkent. Runs a small online shop and a bazaar stall; imports apparel, footwear, accessories and small electronics from Uzbek and Chinese suppliers a few times a month. No logistics department, not a customs expert. This is a hypothetical composite persona: the deck must say so unless the human supplies real interview notes.

**One pain:** She cannot tell, before she pays the supplier, what the shipment will really cost, how long it will really take, and what paperwork will block it. She finds out at the border.

**The depth finding (judges reward one deep insight).** The information gap is a decision gap at the moment of ordering, not a trucking problem. Three sourced facts make it acute in 2026:

1. **Tax-status trap.** Under the 2026 Tax Code, import VAT is 16%, payable in cash before release. Only VAT-registered payers can offset it; special-regime payers cannot register and the VAT becomes a pure cost. Same invoice, same truck: the effective cost differs by about the VAT amount, depending on tax status. Small importers rarely model this.
2. **Classification and date risk.** Duty depends on the code and on the tariff in force on the declaration-registration date. The tariff was amended more than twenty times a year. A wrong declaration costs 25% of the unpaid amount (50% on repeat within a year).
3. **Volatile corridor.** The Gisht-Kuprik / Zhibek Zholy crossing has been closed for reconstruction since Feb 2025 with reopening dates slipping; traffic reroutes to other posts; mandatory digital marking is expanding (footwear now, light industry planned for Dec 2026).

**Thesis:** replace scattered phone calls and Excel with one decision cockpit: photo, landed cost, risk-adjusted time, paperwork, then GO / CAUTION / NO-GO, in Russian, Kazakh, Uzbek and English, inside Telegram.

**Alternatives to beat** (verify before any slide claims it): broker phone calls; spreadsheets; professional customs calculators built for brokers and the Russian market (for example Alta-Soft Taxa Online, TWS); freight marketplaces without customs math. Hypothesis: none combines photo-to-decision, tax-status-aware cost, Kazakhstan 2026 rules, corridor status and SME-grade Telegram UX.

## 4. Verified knowledge base (seed for packages/rules/\*.yaml)

Collected 2026-11-09, mostly from SECONDARY sources (legal-tech blogs, news). Before shipping, re-verify each row against primary text (adilet.zan.kz, the EEC portal, nationalbank.kz, gov.kz/customs) using web tools; set verified\_on and status. If a primary source contradicts a row, the primary wins; note it in docs/ASSUMPTIONS.md.

**Taxes and fees (Kazakhstan, 2026)**

- kz.vat.standard: 16% on imports since 1 Jan 2026 (Tax Code No 214-VIII, art. 503(1)). Secondary.
- kz.vat.pharma: 5% in 2026, 10% from 2027 for listed medicines and devices (art. 503(2)). Secondary. Flag only; the engine refuses pharma in MVP.
- kz.mrp.2026: 4,325 KZT (Law on the 2026–2028 republican budget, art. 7). Secondary.
- kz.vat.registration\_threshold: 10,000 MRP = 43,250,000 KZT turnover (art. 99). Secondary.
- kz.vat.import\_base: customs value + duty + excise + special/anti-dumping/countervailing duties + customs fees, excluding the VAT itself (art. 466(1)). Secondary. VERIFY that fees are in the base.
- kz.vat.credit\_rule: any importer pays import VAT; offset only for VAT-registered payers; special-regime payers are not registered; for third-country imports the credit date is the release date (arts. 447, 480, 481, 99(3)). Secondary.
- kz.vat.no\_cash\_offset: accumulated excess VAT cannot pay import VAT; cash is required (art. 510(1)). Secondary.
- kz.customs.declaration\_fee: 6 MRP = 25,950 KZT per declaration, independent of value (Government Decree No 171 of 05.04.2018, amended by No 631 of 02.08.2023). Secondary.
- kz.customs.prelim\_decision\_fee: 9 MRP = 38,925 KZT; decision within 10 working days (5 for repeat goods) (Customs Code RK No 123-VI, art. 46). Secondary.

**Duties and tariff**

- eaeu.tariff.rate\_date: the duty rate is the ETT rate on the day the declaration is registered (EAEU Customs Code art. 53(1)); ETT has been amended more than twenty times a year, so re-check before filing. Secondary.
- eaeu.tariff.dataset: EEC Collegium Decision No 113 of 15.08.2023 approved machine-readable reference sets of TN VED positions and ETT duty rates inside the EAEU common reference system. Use these official sets as the dataset source; locate the current download on the EEC portal, record version, date and hash.
- kz.tariff.avg\_applied: 5.5% simple average applied rate in 2025 (WTO World Tariff Profiles 2026). Context for the deck only, never used in computation.

**Preferences and origin**

- eaeu.pref.developing: 75% of ETT for listed developing countries (33 users), 0% for least-developed (46), only if country, product and rules of origin all match (Council Decision No 8 of 28.01.2026). Secondary.
- eaeu.pref.china: none. The EAEU–China agreement gives no tariff preferences. Secondary.
- eaeu.fta.in\_force: Vietnam, Serbia, Iran, Mongolia (interim trade agreement in force from 22.07.2026). Secondary.
- cis.fta.uz: TO VERIFY. Uzbek-origin goods may get duty-free treatment under the CIS free-trade treaty with a CT-1 origin certificate; check the exemption list, rules of origin and applicability to imports into Kazakhstan. Chinese-origin goods bought in Uzbekistan do NOT qualify.
- Uzbekistan is not an EAEU member (observer status), so UZ to KZ shipments are third-country imports with full customs clearance. VERIFY the wording.

**Process and time**

- eaeu.release.time: release within 4 hours of registration; up to 1 working day if documents are requested or controls ordered (EAEU Customs Code art. 119).
- eaeu.payment.timing: duties and taxes are due before release (art. 136(9)).
- kz.storage.temp: temporary storage up to 4 months; storage is paid, so declare early.
- kz.deferral: deferral up to 1 month with interest at the NBK base rate / 360 per day; up to 6 months interest-free on five specific grounds. Base rate 16.75% since 24.07.2026 per one source; always fetch the current rate.
- eaeu.de\_minimis: no duties or taxes when one sender, one recipient, one transport document and customs value (excluding transport, loading and insurance to the arrival place) at most EUR 200 at the declaration-date rate; declaration is still required; splitting a consignment is invalid (art. 136(2)). Commission may change the amount; verify on the date.
- kz.penalty: incorrect declaration 25% of unpaid payments, 50% for repeat within a year (KoAP art. 551).

**Non-tariff**

- kz.marking: mandatory digital marking (Tanba system): footwear active (importers warned in June 2026 that import without codes is prohibited), motor oils active, dietary supplements from Sep 2026, light-industry goods planned from Dec 2026 (deputy minister, 8 Oct 2026), further groups 2027–2029. Re-verify the current order and dates; show status per row (active, planned, under discussion).
- kz.conformity: EAEU technical regulations (certificate or declaration of conformity), sanitary, veterinary and phytosanitary documents and licences block release even when duties are paid (EAEU Customs Code art. 135).
- kz.currency\_control: import contracts above a threshold need an accounting number. VERIFY threshold and procedure.
- kz.eco\_obligation: extended producer/importer obligations (utilisation payment) for listed goods (Ecological Code art. 386). Flag only.

**FX**

- NBK official rates: https://nationalbank.kz/rss/rates\_all.xml (latest) and https://nationalbank.kz/rss/get\_rates.cfm?fdate=DD.MM.YYYY (by date). Sanity anchor only: USD about 453.64 KZT on 3 Nov 2026. Never hardcode a rate.

**Corridor facts (dated; re-verify before display)**

- Gisht-Kuprik (UZ) / Zhibek Zholy (KZ): closed for reconstruction since 5 Feb 2025; reopening for trucks expected Q4 2026 after earlier dates slipped (spot.uz, 28 Sep 2026).
- Yallama post: electronic queue (E-navbat) since 17 Mar 2026 (spot.uz).
- Syrdarya post: more than 9,200 trucks in Sep 2026, about one every four minutes, +10% year on year; Navoi to open for trucks; Malik–Syrdarya and Ok Oltin–Tselinny planned as 24-hour international posts (spot.uz, 28 Sep 2026).
- Kaplanbek and Navoi posts opened in test mode in Jan 2025 (KGD); Darbaza–Maktaaral railway completion expected in 2026 with about 20 Mt extra freight capacity (spot.uz, Apr 2026).

**Golden tests (must pass exactly)**

- Customs value 50,000,000 KZT; duty 5% = 2,500,000; declaration fee 25,950; VAT base 52,525,950; VAT 16% = 8,404,152; payments before release 10,930,102; ratio to customs value 21.86%.
- Deferral: 10,000,000 KZT duty at 16.75% / 360 for 30 days = 139,583 KZT (rounded); 180 days = 837,500 KZT.

## 5. Scope tiers and cut lines

- **Tier 0, golden path (must ship, demo-critical):** F1 Snap-to-Shipment, F2 HS Classifier with cost of being wrong, F3 Landed-Cost Engine, F4 Tax-status switch, F5 Verdict and margin, F6 Route Lab with P10/P50/P90, F7 Corridor Board, F8 Output Pack, F19 Demo Replay.
- **Tier 0.5, cheap wow (rules-driven, reuse the engine):** F9 Telegram bot, F10 Pre-flight Check, F11 Origin Intelligence, F12 Compliance Radar.
- **Tier 1, depth:** F13 Quote Normalizer, F14 Shipment Passport with crowd border reports, F15 Pool (simulated, labelled DEMO), F16 Working capital and deferral, F17 Learning Loop, F18 Voice.
- **Tier 2, document and stub only** (roadmap slide plus docs/ROADMAP.md): public API with OpenAPI, forwarder and broker portal, marketplace and bank integrations, e-customs integration, anonymised corridor-intelligence dashboard for authorities (k-anonymity of at least 10), expansion to Uzbekistan, Kyrgyzstan, Tajikistan.

**Cut order when time runs out:** Tier 1 from the bottom (F18 first), then F12, F10, F11, F9. Never cut Tier 0, tests, README, DEFENSE.md or demo replay. With under about 8 hours, ship Tier 0 plus F9, F10, F11 only. If the rules forbid changes after the 9 Nov deadline, anything beyond the submitted commit is roadmap, not demo.
