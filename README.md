# UPC userscripts

Tampermonkey userscripts that improve Halaxy for Urmston Physio Clinic.

## Install (once per PC)

1. In Firefox, with Tampermonkey installed, open **[the UPC Halaxy scripts loader](https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/loader/upc-loader.user.js)** and click **Install**.
2. Delete any Halaxy scripts installed or pasted in earlier (calendar controls, chimes, branding and so on). The loader runs all of them, so old copies would run twice.
3. Open Halaxy. The first page fetches every script and starts them.

That is the only install. Scripts added to this repository later reach every PC by themselves.

## Scripts

| Group | Script | What it does |
|---|---|---|
| Billing | Bank statement | Finances > Bank statement (CH only): open the Starling statement PDF, match each insurer payment to its invoices, and record them as Direct Deposit on the bank date after confirming. The only script that records payments. | |
| Billing | Insurer payments due | Finances > Insurer payments due (CH only): insurer invoices marked Issued still unpaid 30 days after their invoice date, with a count on the menu. Reads only. | |
| Billing | Invoice Funder | Halaxy's own Invoice Funder button on a patient invoice opens the clinic's flow: picks this patient's unbilled fees for the claim (past, last 6 months, not Issued; did-not-attend and £0 fees listed with their comments but not ticked), merges them onto one invoice, invoices the funder once as a new organisation invoice and marks the patient invoice Issued. Afterwards, left-out cancelled fees can be kept or set to £ 0.00. Halaxy's original is one click away in the pop-up (Use Halaxy's Invoice Funder). Asks first, checks every step. Script file: bill-funder.user.js. | |
| Billing | Portal fill | "Fill on the Bupa portal" / "Fill on the AXA portal" on a Bupa or AXA funder invoice, also offered at the end of Invoice Funder: opens the insurer's provider site and fills the claim from Halaxy (fees, invoice number, membership and authorisation numbers, patient details, for AXA a condition from the notes to check), one fee per treatment line, and stops before Submit. Once the portal says it was submitted, asks whether to mark the funder invoice Issued. You log in to Bupa yourself; the fill carries on once you're in. If a fill fails, CH gets a task on the funder invoice. AXA payee details are built in (changeable in Script settings > Portal fill: settings). Needs loader 1.2.0. | |
| Billing | Ready to bill | Finances > Ready to bill, for CH and WP: insurer patients whose unbilled fees are due to be billed (authorisation used up, no visit for 14 days and nothing booked, last working day of the month, fees 3 months old), each with an Invoice Funder button (month end, old fees and the excess hold apply to Bupa, AXA, WPA and Aviva only; the hold uses the excess from the Bupa or AXA intake form); patients not due yet or held for the excess greyed below with links to their invoices; cancelled or did-not-attend fees shown with their comments and Set to £ 0.00. A count on the menu item. | |
| Billing | Rebate sync | Change a rebate on the patient or funder invoice and the linked line on the other follows. Asks before changing anything. | |
| Billing | Remittances | Finances > Remittances: read a Bupa, WPA, AXA or Aviva remittance (typed or scanned PDF), match each line to its Halaxy invoice, flag differences, move excesses to the patient after one confirmation, and attach the remittance to each invoice. Never records payments. | |
| Patients | Appointment recorder | Start Appointment on a clinical note records the session in a small window of its own, saved on this PC every 5 seconds, with a sound level, a microphone choice (changing it carries on in the same file), a "No sound" warning, the time to finish by (with soft chimes 10 and 5 minutes before), a warning after 75 minutes and a stop after two hours; Finish Appointment stops it. Each recording is kept on the PC for 14 days, and a copy (titled with the time, patient, practitioner and note) is attached to the "UPC scripts (recordings)" organisation for 2 days. Patients > Recordings lists this PC's recordings with their patient, practitioner and note (Download gives one file, Delete). After Finish the window goes to Heidi, uploads the recording as a new session and puts Heidi's completed note into the Halaxy note (asking first if the note has text, with Undo); the note is covered meanwhile, with Cancel. | |
| Patients | Dictation | In a clinical note, hold the ` key where the words should go and speak: a speech model running on this PC (Whisper Base unless another is chosen, downloaded once) writes them there while you carry on typing, with anatomy and physio terms put right. A quick tap types ` as usual. Patients > Dictation Test compares the models, with test phrases it scores. Nothing leaves the PC. | |
| Patients | Feedback alerts | Feedback Request survey responses that need a look (Below expected, or Satisfactory with a comment) become a Halaxy task for CH on the patient's profile, with the score, answers and comment; completing the task marks it dealt with. Added automatically, never twice. Responses whose patient can't be found for certain are counted on Reports > Surveys and listed in Script settings > Feedback alerts: show results. CH only. Script file: survey-feedback.user.js. | |
| Patients | Open-ended patients | Patients > Open-ended patients (CH only): patients left open-ended in their last note, last seen 3 weeks to 3 months ago, with nothing booked. A list with a count; sends nothing yet. | |
| Patients | Patient statuses | Keeps patient statuses up to date by itself while CH is signed in: Current (self-funded), Claimant (funded, including insurance appointment types), Discharged (6 weeks with nothing booked, or the last note says so); Contacts who book are moved over. Review and other statuses are left alone. "Patient statuses: recent changes" lists what changed. | |
| Patients | Review requests | Patients > Review requests, for CH: finished patients (nothing booked; from the day after a visit whose notes say discharged or goals met, otherwise after 2 weeks; up to 4 weeks) with a good outcome in their notes, Progress Update form or Feedback Request survey (Excellent counts for, Below expected against), ready for the Review Request follow-up. Send it, or label No review request, from the list (asks first). Leaves out anyone already asked, labelled, under 16 or owing money. | |
| Calendar | Alerts | Arrival chime and chat alarm in one script. Sounds once per PC however many tabs are open; a click in any tab stops the alarm; each sound can be switched off per PC in Script settings. | |
| Calendar | Calendar controls | Clinic calendar defaults, compact 15-minute zoom, accurate time line, Just me / All practitioners, live refresh from other PCs, drag fixes, resizable personal appointments, 24-hour time picker, durations from fees, green paid £ on £0 invoices. | |
| Calendar | Forecourt lights | Reminders for the forecourt lights timer on clinic evenings: turn it on (with the times from Urmston's sunset), move its on time, change its clock for BST/GMT, and turn it off the next day. Off until switched on per PC in Script settings (Forecourt lights: settings). No requests to Halaxy. | |
| Calendar | Outstanding actions | Notice at the bottom centre of today's attended appointments with an unpublished note, and unpaid self-funded invoices. Your own appointments by default; Show everyone for the whole clinic. Reception sees everyone. | |
| Calendar | Task stamps | In Halaxy's task pop-ups and an appointment's Comments in the calendar, when you click into the box, starts each new entry in the comment with the date, time and the signed-in person's initials ("2026-11-11 15:49 CH"), under what's already there, followed by a "- " bullet. Enter continues the bullets, Enter on an empty one ends them, Shift+Enter is a plain new line. An empty stamp is taken off if you save without typing. Tasks the scripts add are stamped with the script's name, one point per line starting "- ". | |
| Look | Auto-expanding text boxes | Text boxes and rich text editors grow to fit their content instead of scrolling. Editors show every toolbar button, and new lines stay single-spaced. In clinical notes, "- " lines carry on. | |
| Look | Branding | Clinic colours, logo, favicon and font in Halaxy. | |
| Look | HTML source for emails | A `<>` button on email editors to edit the body as raw HTML with a live preview. | |
| Look | Mobile layout | On a phone: Halaxy fitted to the screen on every page, a slide-out menu, a phone-sized calendar, and a button to switch to the desktop layout. Does nothing on PCs. | |
| Look | Toast alerts | Halaxy's alert banners float in the corner instead of pushing the page about. | |
| System | Block reporting to Halaxy | Stops the services Halaxy's pages report through (Sentry error reports, Userpilot analytics, tours and announcements) loading or sending anything from our PCs, so errors, clicks and requests from our scripts stay on the PC. Userpilot can be let through again per PC in Script settings. |
| System | Core library | Shared helpers the other scripts use, including request pacing so our traffic stays modest. Does nothing on its own. | |
| System | Health check | Checks that what our scripts rely on in Halaxy is still there, notes Halaxy updates, and collects script errors and update problems. Shows a small notice at the bottom centre only when something needs looking at, and only to Carl Healy (it still collects on every sign-in); Script settings > Health check: show results at any time. | |
| System | Script settings | "Script settings" in Halaxy's account menu: every script's options (instead of the Tampermonkey menu), which scripts run on this PC, stable or beta, and updates. Needs loader 1.1.0. | |
| Retiring | Custom Reports (retiring) | Reports menu item: invoices, appointments or patients with any filters, chosen columns and saved views. Read-only. Retired 11 Nov 2026 (CH): removed from beta; leaves stable when Insurer payments due goes to stable, as Ready to bill, Insurer payments due and the other tools now cover what it was used for. | |

Scripts are named "UPC <Group>: <Name>" and listed under their group in Script settings and the loader panel. Beta only for now (waiting for CH's check on live Halaxy): Bank statement, Block reporting to Halaxy, Insurer payments due, Portal fill, Patient statuses, Open-ended patients, Mobile layout.

## How it works

- `loader/upc-loader.user.js` is the only script installed on the PCs. It keeps a copy of every script listed in `stable/scripts.json` (or `beta/scripts.json`) and runs each one on the Halaxy pages its header asks for, before Halaxy's own scripts when the header says `@run-at document-start`.
- Every 10 minutes it checks GitHub in the background. New scripts start straight away; changed ones are used from the next page load. A new version with a syntax error is refused and the working copy kept. If GitHub can't be reached, the saved copies keep running.
- **Settings:** Halaxy's account menu (your name, top right) > **Script settings**. Shows every script's options, each script's version, lets a PC switch individual scripts off, choose its channel, and check for updates now. The Tampermonkey menu keeps **UPC scripts: settings and updates** as a way in if Halaxy's menu ever changes (and on PCs without Script settings yet).
- The loader itself updates through Tampermonkey's normal update check (Settings > Script Update).
- GitHub can serve the old copy of a file for about 5 minutes after a change, so an update reaches the PCs within about 15 minutes of merging.

## Channels

- **stable/**: what the clinic PCs run (the default).
- **beta/**: what CH's PC runs, chosen in the loader's settings. Changes land here, get tested on live Halaxy, then are copied to `stable/` once CH says beta works.

The channel is saved on each PC, not synced, so Firefox Sync never moves a clinic PC onto beta.

## Rules

- **Never commit patient data**: no recon exports, screenshots, remittances or copied Halaxy pages. This repository is public. `.gitignore` blocks the common cases, but check every change.
- No passwords, keys or tokens. Scripts use the logged-in Halaxy session only.
- Every change goes through a pull request, merged once the checks pass. Bump `@version` in every file you change and run `python3 tools/build_manifest.py`, or the PCs won't update.
- Run the tests in `tests/` before merging.

## Tests

```
python3 tools/run_tests.py                     # everything: check_scripts.py, then every tests/<script>/test_*.py
python3 tools/run_tests.py remittances         # only the tests in these folders
python3 tests/check_scripts.py                 # every script: headers, channels, syntax, script lists, no identifiers
```

GitHub runs all of them on every pull request (`.github/workflows/tests.yml`), in five groups at the same time (a new test folder must be added to one of them). Each test runs the beta copy against a mock Halaxy page with invented data; a few take the stable copy as an argument (`python3 tests/alerts/test_alerts.py stable/alerts.user.js`).

Needs Python 3 with Playwright (Chromium), reportlab, Pillow and astral, and Node.js with npm (the PDF, text recognition and jQuery libraries some tests serve are installed into their test folder on first run).

## Background

The Urmston Physio Clinic Claude project holds the system specification (`upc-scripts-spec.md`), the Halaxy mappings our scripts rely on, confirmed on live Halaxy (`halaxy-mappings.md`), and background on how Halaxy works (`halaxy-reference.md`).
