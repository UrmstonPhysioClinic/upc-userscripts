# Changelog

## Appointment recorder 0.4.17, 21 Dec 2026 (beta)
- Heidi not signed in (CH, 21 Dec 2026: Heidi wasn't signed in at Finish; the step waited 90 seconds behind its cover and gave up as if Heidi were slow, and a press of Send to Heidi after signing in was needed).
  - **Noticed:** Heidi's sign-in screen (an email or password box, a sign-in address, or its sign-in buttons, with no New session), when the Heidi window gets ready at Start as well as at Finish.
  - **While it shows:** no cover over it, a line at the top of the Heidi window, "Heidi Not Signed In" in the Halaxy tab ("Sign in to Heidi in the Heidi window.", Show Heidi window), and "Sign in to Heidi in the Heidi window" on the note. It waits up to 30 minutes instead of 90 seconds, and Firefox doesn't ask about leaving the page while signing in.
  - **Signed in:** the step carries on by itself. A Heidi window that reloaded while signing in (and forgot the recording) is offered it again after a minute's silence. The pop-up closes once Heidi is working again.
- A failed send reaches the health check only if it is still failed 15 minutes later (sent again and worked since: not reported).

## Authorisations 0.1.3, 21 Dec 2026 (beta)
- A used-up referral with an appointment booked past it (CH, 21 Dec 2026: further treatment requested): Halaxy shows "<date> referral invalid (5/5 attended)" on its own line, which the health check reported as Halaxy having changed. It is now read: Booked and Left go under that line, with "Referral used up (5 of 5 attended): this appointment isn't covered by it." The policy's own Expiry row is no longer taken for the referral's.



## Core 0.1.125, Ready to bill 0.4.22, Insurer payments due 0.1.18, Review requests 0.5.24, Open-ended recalls 0.4.14, Missing details 0.2.17, Patient statuses 0.2.15, Feedback alerts 0.1.11, 19 Dec 2026 (beta)
- No more waiting for a check that isn't running (CH, 19 Dec 2026: Ready to bill showed "Checking in another tab..." every time after switching tabs). A page that left mid-check never said it had finished, so for up to 5 minutes every visit waited for it. Now a check is let go when its page goes, and renews its claim every 20 seconds while it runs, so one left behind is free within 90 seconds (core's UPC.tabLock, used by all seven scripts that share a check between tabs).
## Core 0.1.124, Health check 1.1.84, 19 Dec 2026 (beta)
- One Unpaid Invoices report for every page (CH, 19 Dec 2026): ten pages read Halaxy's Unpaid Invoices report, each its own. Now a report read on a PC is reused by its other pages and tabs for up to 5 minutes (a report from an earlier date covers a later one), so the second and third billing page opens without waiting for it again, and Halaxy is asked less. Never reused once something that changes what is owed has happened since: a change sent to Halaxy from this PC, or Bank statement, Invoice Funder, Remittances, a rebate change or a write-off on any PC. Check now always reads it again.
- Check timings (CH, 19 Dec 2026: an audit of timings and requests): every page check is timed on its PC (how long, how many requests, Halaxy's time and the time spent waiting our turn, and the slowest request), with each day's requests by address. Health check: check timings (in Script settings, Options) shows them by page, slowest first, with Download and Clear. Nothing leaves the PC.
## Missing details 0.2.16, 19 Dec 2026 (beta)
- The missing part of an address is named (CH, 19 Dec 2026): "postcode" and/or "house number" when there is a first line, "address" only when there is no usable first line. On the banner, the calendar mark, the list and To do; the help pop-up has a key. Patients found missing "address" before this are read again.

## Accounts overview 0.2.0, Accounts 0.1.5, To do 0.2.23, 18 Dec 2026 (beta)
- **Needs Attention** on the Accounts overview (CH, 18 Dec 2026: "trace the money, and be notified about and act upon individual items that need attention"): one card per kind, each item with its date, amount and where to act:
  - Due to Bill (Ready to bill's due patients, with Invoice funder).
  - Billed, Not Submitted: invoices billed to an insurer and still Active, due for submission at once.
  - Insurer Payment Overdue: submitted, unpaid 30 days after their date.
  - Remittances to Finish: not attached, excess to move, needs checking, deposit to apply, payment overdue.
  - Bank Statements to Finish: last month's statement not read (from the 15th), payments to record or check, deposits with no remittance 10 days on.
  - Excess Payment Not Scheduled: an excess billed to the patient with no card payment scheduled (held ones left out).
  - Excess Unpaid After Its Card Payment: still unpaid the day after its scheduled payment.
  - Self-Funded Unpaid: from the day after the invoice date.
- One count: the Overview's menu item, the Accounts menu item and To do show the number of items needing attention; To do shows one Accounts card instead of one per Accounts page. Checked in the background every 2 hours (visible tab), and before it's shown when another Accounts list has changed.
- One invoice page read per excess, to see its scheduled card payment; the rest from the Unpaid Invoices report and the Accounts pages' shared lists.

## Accounts overview 0.1.1, Unpaid self-funded invoices 0.4.1, core 0.1.123, 18 Dec 2026 (beta)
- Clinic settings: the people settings are under "Access" (was "Who sees what").
- Unpaid self-funded invoices: no Excesses Owed card (CH, 18 Dec 2026: distinct from self-funded; mostly paid within a week by the scheduled card payment). They show on Remittances and as a row of the Accounts overview, which links there.
- Accounts overview: Excesses owed and Self-funded each on their own, no "Owed by patients" (CH, 18 Dec 2026: "distinct categories"). No To Write Off card: the write-off is a temporary clean-up, not for the overview; those invoices aren't counted.
- Both: an organisation's invoice counts only when it is an insurer's own (funder an insurer, payer that insurer), so the tenants' rent invoices aren't counted as insurer money or listed to write off.

## Accounts overview 0.1.0 (new), Accounts 0.1.4, core 0.1.122, Health check 1.1.83, 18 Dec 2026 (beta)
- **Accounts Overview** (CH, 18 Dec 2026: "eyes on the money at every step"): the first Accounts tab, so Accounts opens on it. For Carl and Wendy (Clinic settings, Who sees what: Accounts overview).
  - Summary: owed to the clinic, received but not yet applied (deposits on the insurer profiles), and still to come in (owed less those deposits).
  - Owed to the Clinic, each invoice counted once at its step: owed by insurers (not billed yet, billed not submitted, submitted under 30 days, submitted 30 days or more) and owed by patients (excesses owed, self-funded), each with a count and amount, linking to the Accounts page it is worked on.
  - To Write Off: funded invoices over 6 months old and self-funded over 6 years old, not in the totals.
  - One Unpaid Invoices report and one deposit list per insurer profile; read again when over 15 minutes old or when another Accounts list changes. Reads only.
- Core: the live list code `overview` ('ovw'), the Who sees what setting, and the menu order.

## Unpaid self-funded invoices 0.4.0, 18 Dec 2026 (beta; Accounts 0.1.3, Bank statement 0.6.4, Health check 1.1.82, Insurer payments due 0.1.17, Ready to bill 0.4.21, Remittances 0.9.9 for the new name)
- Unpaid private invoices is now **Unpaid Self-Funded Invoices** (CH, 18 Dec 2026: "we tend to use self funded rather than private") on the tab, menu, page, To do and in Script settings.
- Self-funded invoices only (funder blank or Self-Funded), newest first so anything missed recently is at the top: This Week, Between 1 and 4 Weeks, Over 4 Weeks, then Over 6 Years when there are any.
- **Excesses Owed**: the excess a patient owes on a funded invoice already billed to the insurer, as before, in its own card.
- **Funded, to Write Off**: funded invoices over 6 months old (CH: "6 months is good"), whether the fees are still on the patient's invoice (past Ready to bill's 6 months) or billed to the insurer, with Write off as before. Funded fees under 6 months old stay on Ready to bill only.
- The count on the menu and To do is the invoices to write off. The help pop-up is rewritten to match.

## Ready to bill 0.4.20, 18 Dec 2026 (beta)
- Each card's heading gives what its unbilled fees add up to: "Not Due Yet (9, £ 1,240.00)" (CH, 18 Dec 2026: what we have outstanding at a glance). Not-attended fees aren't included.


## Core 0.1.121, Cards on file 0.1.6, Unpaid private invoices 0.3.3, Record retention 0.1.8, Review requests 0.5.23, Open-ended recalls 0.4.13, Patient forms 0.1.16, Ready to bill 0.4.19, Invoice Funder 0.8.10, Insurer payments due 0.1.16, Remittances 0.9.8, Bank statement 0.6.3, Missing details 0.2.15, To do 0.2.22, 18 Dec 2026 (beta)
Live lists (CH, 18 Dec 2026: "wherever a user looks, they are not looking at outdated information, and are not required to press Check now").
- **Never stale on opening:** a page shows its list only while it is current (its usual limit: 5 minutes for To do, 10 for Ready to bill, Insurer payments due and Remittances, 15 for Patient forms, 30 for Review requests, Open-ended recalls and Missing details, an hour for Unpaid private invoices, a day for Cards on file, a week for Record retention). Otherwise it checks again first and shows the progress bar, not the old list. Remittances keeps its rows (an open remittance sits under its row) and shows "Not checked yet" until each status is checked again.
- **Actions show everywhere at once:** a card removed, an invoice written off, records set to Deleted, a review request sent or not asked: shown as done in every tab and on every PC (a shared note, "UPC shared checks: Live", lines kept 3 days), including after reopening the page. Before, Cards on file, Unpaid private invoices and Review requests forgot them on a reload until the next check, and Review requests offered Send review request again.
- **Related pages:** recording payments on Bank statement makes Remittances, Insurer payments due and Unpaid private invoices check again before they are next shown; Invoice Funder does the same for Ready to bill and Unpaid private invoices; a rebate change (Rebate sync, Remittances) for Unpaid private invoices and Insurer payments due; a task added by any script for To do. On any PC.
- **While open:** every page re-reads what other tabs and PCs have done every 2 minutes while someone is using the PC, and on coming back to the tab or the PC, and checks again before its list goes out of date (the list stays on screen meanwhile). Bank statement reads its register again each time too. Missing details drops a patient once their page has been opened after saving the details, on any PC.
- Changes made in Halaxy directly still show at the next check, which each page's limit bounds.

## Missing details 0.2.14, 18 Dec 2026 (beta)
- House names (CH, 18 Dec 2026). A first line starting "The" ("The Grange"), or with a street below it ("Ivy Bank" above "Church Road"), counts as a house name, so it no longer shows "house number" missing. Patients found missing a house number under 0.2.13 are read again.

## Missing details 0.2.13, 18 Dec 2026 (beta)
- House number (CH, 18 Dec 2026: no check for a building number). An address needs a number in its first or second line ("12 Church Road", "Flat 3"), or a house name as its first line ("Rose Cottage"). A first line that is only a street ("Church Road", "Oak Court") with no number shows "house number" missing on the banner, the calendar mark and the list.
- Every patient is read again under the new rule (at the usual pace, shared between the PCs).

## Appointment recorder 0.4.16, 16 Dec 2026 (beta)
- A recording left running into the next session (RH, CH, 16 Dec 2026: a recording not finished took in the next patient, and Start stays shut while it runs).
  - **Asked at once:** opening another patient's note while a recording runs shows "Still Recording": "<patient> has been recording since 10:02. Finish it and start recording this appointment?", with the time to move from, "Leave it running" and "Finish previous and start this". Asked once per recording and note; the button stays on the note.
  - **The move:** the running recording is finished and everything after the time chosen is cut from it and put at the start of this appointment's recording, so neither note has the other patient's session. First guess for the time: the later of the note being opened and this appointment's booked start. Done when the recording is joined for Heidi or Download; kept on the PC that made the recordings.
  - Recordings help covers it.

## Core 0.1.120, Health check 1.1.81, Task stamps 0.2.3, 16 Dec 2026 (beta)
- The signed-in person's name is read from the account button's name alone. Since Halaxy's new look the button also holds the initials, so before Halaxy had said who was signed in the name read "CHCarl Healy": To do showed no tasks for me until Check now (CH, 16 Dec 2026), the health check could stay hidden and a task stamp could take the wrong initials.

## Remittances 0.9.7, core 0.1.119, 16 Dec 2026 (beta)
- Remittances: "Payment overdue" only once a bank statement read runs to 10 days or more after the payment date and the money wasn't on it (CH, 16 Dec 2026: statements are read monthly, so days since the payment date said overdue too soon). Until then: "Not in the bank". The note says which statement: "not on the bank statement to 31-Dec-2026".
- Core: the browser tab title is checked once a second instead of on every change, so it can never chase anything else that sets the title (16 Dec 2026: Remittances froze a PC for ten minutes; a title tug-of-war was the likeliest cause). The same tug-of-war froze the tab when Script settings was opened from To Do (CH, 16 Dec 2026): for a moment both pages were shown, each setting the title back to its own. Now one holder serves all our pages, newest on top, so a page opened over another names the tab and the one underneath gets it back when it closes.
- Core: a page of ours that keeps changing itself (over 40 rounds of changes a second for 5 seconds) is closed, says so on screen ("<Page> stopped responding and was closed. Reload the page to open it again.") and tells the health check which page it was.

## Core 0.1.118, 16 Dec 2026
- Help pop-ups easier to read (CH: "That is ugly"): section headings at card-heading size with a line between sections, and the key's terms and descriptions in two even columns.

## Help on every page, 16 Dec 2026 (Appointment recorder 0.4.15, Bank statement 0.6.2, Cards on file 0.1.5, Dictation 0.2.5, Insurer payments due 0.1.15, Missing details 0.2.12, Open-ended recalls 0.4.12, Patient forms 0.1.15, Ready to bill 0.4.18, Record retention 0.1.7, Remittances 0.9.6, Review requests 0.5.22, To do 0.2.21, Unpaid private invoices 0.3.2)
- Every page of ours has its help (core's UPC.ui.help, Halaxy's help button at the right of the title bar): what the page is for, its cards, how to use it, and how it relates to the other pages. Remittances' status key moved from the bottom of the page into its help.

## Core 0.1.117, Script settings 0.3.3, 16 Dec 2026
- Help on our pages (CH): a page whose script sets its help (`UPC.ui.help.set(title, html)`) gets Halaxy's own help button (question mark in a circle) at the right of its title bar; it opens the help in a pop-up. Script settings has its help; the other pages follow in their own chats.

## Remittances 0.9.5, 16 Dec 2026 (beta)
- A Status Key card under the lists says what each status means (CH, 16 Dec 2026).
- "Not checked" is now "Not checked yet": a remittance whose status hasn't been worked out since it was read. A remittance read while a check was already running now gets a check of its own straight after, and a check skipped while Halaxy asked us to wait runs once the wait is over, so it no longer stays "Not checked yet" until the next Check now.
- "Hold excess" button in sentence case.

## Remittances 0.9.4, 16 Dec 2026 (beta)
- Remittances reads layouts it doesn't know (CH, 16 Dec 2026: "ad-hoc remittances"): every row with one of our invoice numbers and amounts, each amount placed by the column heading above it (claim, paid, patient's share, shortfall), or with no headings the first amount as the claim and the last as paid; the date, reference and Total row too. It is always marked "Check before applying", can be corrected by hand like a scanned one, and is never attached without that check. An insurer the remittance doesn't name takes the name of the profile its invoices are billed to.
- Remittances reads Aviva's "Provider statement" (CH, 16 Dec 2026): each invoice's claim amount, patient liability, contract shortfall and amount paid, the statement date and the total. It found no invoices on one before.

## core 0.1.116, 15 Dec 2026 (beta)
- The browser tab names our pages as Halaxy names its own: "Halaxy - Remittances", "Halaxy - Bank Statement" (CH, 15 Dec 2026). It is held while our page is shown, as Halaxy set its own title again as its page loaded underneath ("Halaxy - Invoices" on Remittances). Halaxy's own title comes back when our page closes.

## Remittances 0.9.2, Bank statement 0.6.1, core 0.1.115, 15 Dec 2026 (beta)
- Remittances: a typed remittance whose last page has only a footer (Bupa's phone lines note) is read as typed, not scanned (CH, 15 Dec 2026). A remittance counts as scanned only when no page has text.
- Remittances: one kept as scanned that is really typed is put right when it is checked again (Retry, or View of rows kept by an older version): its PDF on the profile is looked at, and the scanned mark and its warning cleared. Its history says "Typed, not scanned".
- Remittances: "attached" comes from Halaxy. A remittance already on every one of its invoices counts as attached however it was read, so reading it again never makes it "Not attached".
- Remittances: "As at" is when the rows were last checked in Halaxy, not when they were last saved. Rows kept by an older version are checked again on View instead of being shown with their old wording.
- Bank statement: "As at" keeps the time of the last full check when only some rows were recorded since.
- Core: a row opened with its details under it is one block: a pale purple background, a purple bar down the left and a purple line at its end, so the next row is clearly another item (Remittances, Bank statement).

## Remittances 0.9.0, Bank statement 0.6.0, core 0.1.114, 11 Dec 2026 (beta)
- Remittances and Bank statement laid out so it's clear what you're looking at (CH, 11 Dec 2026):
  - View opens a remittance or statement under its own row in the list, with Hide to close it. It no longer opens at the top of the page.
  - "Upload remittance" and "Upload statement": a purple button at the top right that opens an upload pop-up. The "Read a Remittance" and "Read a Bank Statement" cards are gone.
  - A new upload shows in a "New Remittance" or "New Statement" card at the top until it's in the list, then opens under its row.
  - Delete, after asking:
    - Remittances: takes a remittance off the list. Its PDF on the insurer's profile and invoices, and any excess moved, stay.
    - Bank statement: takes a statement off the list and deletes its register entry on the Starling Bank profile. Deposits and payments recorded from it stay.
    - Uploading it again brings it back.
- Core: a list can have a details row under a row (`tr data-upc-detail="<id>"`). It stays under its row through sorting, search and paging, and is not counted.

## Remittances 0.8.0, Bank statement 0.5.0, core 0.1.113, 11 Dec 2026 (beta)
- No more tasks for money that hasn't come (CH, 11 Dec 2026: tasks are for when something goes wrong and for one-off issues; too many and nothing gets done). These are now shown and counted where the work is done:
  - Remittances: a remittance whose money isn't in the bank 10 days after its payment date shows "Payment overdue" under Needs Action. It counts on the menu for whoever applies deposits.
  - Bank statement: a deposit still waiting for its remittance 10 days after the bank date shows "No remittance yet" on its row and counts on the menu.
- Remittances now puts its count on To do as well, one line per remittance.
- Clinic settings: the 10-day setting reads "Overdue when a deposit and its remittance are still not matched after".
- Wording (CH, 11 Dec 2026: names a new user can understand, no AI filler):
  - Remittances list: "For You" is now "Needs Action" and "Waiting" is "In Progress".
  - Remittances statuses: "Needs checking", "Deposit to apply" and "Payment overdue".
  - Remittances results: "Excess to move", "Move unfinished" and "Do by hand".
  - Remittances: "Excess move unfinished", and "Finished moving the excesses left part way."
  - Remittances: an invoice the remittance pays in full shows "No excess", with "No payment recorded in Halaxy yet" (or "Payment recorded in Halaxy"). It used to say "Paid in full", which read as paid in Halaxy (CH, 11 Dec 2026). A moved excess shows "Excess moved" (was "Done"), with how much and to which patient invoice, also when the remittance is read again after the move (it showed as paid in full).
  - Invoice Funder 0.8.9: the pop-up's button says "Invoice funder" (was "Bill funder"), or "Merge and invoice funder", in Halaxy's own words.
  - Bank statement: "Insurer Payments", and "Possible invoices" (was "May be for"). Its matching notes are now short facts, for example "Remittance ref 2455419, 30-Sep-2026 (same reference as the bank)", where they used to explain the reasoning.

## Health check 1.1.80, core 0.1.112, Packages 0.3.6, 11 Dec 2026
- Health check: a script problem on a login the health check isn't shown to becomes a Halaxy task on UPC scripts (settings) for the person Clinic settings names under Who gets tasks (new: Script problems on other logins, default Carl Healy), once a day for the same problem on the same login. The task says which script, the message, the login, the page and Halaxy's version. CH, 11 Dec 2026: Packages failed on Diana's login and nobody was told.
- Core: our pages hide Halaxy's own page underneath (#frame) while shown: on a patient's Clinical Notes, its notes list and side rail were drawn over Script settings.
- Packages: every error it shows in the appointment panel is reported to the health check, not only "has changed" ones.
- Packages: a login that can't run the reports behind the counts (most clinicians can't see Finance reports; Diana, 11 Dec 2026) uses the counts another login shared on UPC scripts (settings), however old, and doesn't try the reports again for 6 hours; its error shows only when there are no shared counts at all.

## Record retention 0.1.6, 10 Dec 2026 (beta)
- Count in the menu and a card on To do (CH, 10 Dec 2026): the number of Due records, kept up to date as records are set to Deleted.
- Checked about once a week (CH: no need for more): in the background on a PC in use, when the page opens if the last check is over a week old, and with Check now. Before this it was only checked when the page was opened.
- Only one PC in the clinic checks (CH, 10 Dec 2026): the time of the last check and the Due count go in the scripts' shared Admin Note (numbers only, no names). The other PCs show that count, and read the list themselves only when the page is opened.

## Cards on file 0.1.4, 10 Dec 2026 (beta)
- The same card saved more than once (CH, 10 Dec 2026: "Not changed: ... there are 3 cards ending 3853 on the Funding tab"). Whether cards are due is decided for the patient, so all their cards are, and any card ending the same can go: each row removes one, the Funding tab read afresh each time, so ticking every copy removes every copy.

## Appointment recorder 0.4.14, 10 Dec 2026 (beta)
- Heidi's note picked up again (CH, 10 Dec 2026: the Heidi window sat on "Uploading the recording" with the note written). Heidi has changed how it sends the recording, so the step never saw the upload it waited for. It now asks Heidi for the note from 12 seconds after giving it the file, whether or not it saw the upload; an upload seen refused still stops it.
- The note is asked for at Heidi's newer address (v2-2) and the older (v2) in turn, and its answer is read whether it lists notes or gives one, with the status in any case.
- Uploads to Heidi's API or cloud storage by any route are watched (XHR or fetch).

## To do 0.2.20, 10 Dec 2026
- Halaxy's bell is only reported as changed if its alerts are still missing 30 seconds after the page opens (tried at once, then at 3, 10 and 30 seconds): on 10 Dec a page where Halaxy set them up late raised a false alarm in the health check.

## core 0.1.111, 10 Dec 2026 (beta)
- Deposits are applied from each invoice's own Deposit pop-up, one invoice at a time, as done by hand (CH, 10 Dec 2026). The profile's "Apply deposit as invoice payment" list stops at 20 invoices, oldest first, so recent invoices were never offered there (live: UPC-38239). Each payment is checked against the deposit's balance. If it stops part way, the message says which invoices were paid.
- Taking a practitioner off a deposit uses the Edit pop-up's own field (Assigned practitioner, `form[linkPrG]`, capture 10 Dec 2026), and only when the invoice's pop-up doesn't offer the deposit.

## core 0.1.110, Health check 1.1.79, 10 Dec 2026 (beta)
- Deposits are added unassigned. Halaxy's Add deposit pop-up now fills in the signed-in practitioner, and a deposit assigned to a practitioner can only pay their invoices. So Apply offered only Carl's old invoices and refused the insurer invoices (live, 10 Dec 2026: 4 deposits).
- Applying a deposit that is assigned to a practitioner first takes the assignment off with the deposit's own Edit pop-up, and checks it in the list.
- The health check also watches the deposit list's practitioner field and the Add deposit pop-up's practitioner box.

## Remittances 0.7.1, core 0.1.109, 10 Dec 2026 (beta)
- Remittances: **View** carries on where the remittance was left (CH, 10 Dec 2026: "jump back in as if it had been just uploaded"). The rows, results and buttons come back as they were at its last run, with "As at <time> (<who>)", and nothing is asked of Halaxy until a button is pressed. Every action still checks Halaxy before changing anything. Retry checks every invoice again. The PDF is fetched from the profile only when attaching or filing needs it.
- Remittances: **Open PDF** opens the PDF in one new tab (it opened an empty tab and then another).
- Remittances: space between the buttons in a row.
- Core: while a script waits for Halaxy (pacing, Halaxy busy, spacing between changes), a progress bar shows the moving "working" bar with the countdown, and goes back to showing how far along once the wait is over (CH, 10 Dec 2026).

## Bank statement 0.4.0, 10 Dec 2026 (beta)
- Each statement's payments are kept as they stand, for every PC, in the Admin Note "UPC shared list: Bank statements" (CH, 10 Dec 2026: "a persistent workflow ... come back and complete actions later"). **View** carries on from there at once, with its buttons and "As at <time> (<who>)". **Check now** matches the payments again in Halaxy.
- Payments still to do (to record, apply, choose or add a task for) count towards the Bank Statements menu number, along with a statement that is due. The list shows each statement's count.
- Recording never adds a deposit twice: one already on the profile for that bank line (found by its note) is used.
- A deposit Halaxy refused to apply keeps its **Apply** button, and counts as still to do.

## Patient forms 0.1.14, 10 Dec 2026 (beta)
- Filled-in forms (CH, 10 Dec 2026: a form filled in at 13:48 still got its 18:00 reminder; no PC was in use after 15:20, so the one check, from 16:30, never ran): once a reminder is set up, whether the form has been filled in is checked about hourly while a PC is in use, and once more from 16:30. A few a run.
- No reminder set up twice (9 Dec 2026: a PC whose run stopped part way had set up two reminders without recording them, and another PC set them up again): before setting one up, a reminder already in the patient's scheduled emails for that time is used.

## Bank statement 0.3.0, 9 Dec 2026 (beta)
- Statements Read (CH, 9 Dec 2026): every statement in the register on the Starling Bank profile is listed, newest first, with its period, transactions, insurer payments (and how many are still to do), and who read it and when.
- **View** shows a statement again as just after reading it: its insurer payments are checked again in Halaxy, with the same buttons. The statement itself is still not stored (CH). Each register entry now also keeps its insurer payments in a form the script can read back (a "data" line), and nothing else from the statement. Entries written before this have no View until the statement is read again.
- **Open PDF** for the statement read in this tab.

## Remittances 0.7.0, 9 Dec 2026 (beta)
- Every remittance read stays on the page (CH, 9 Dec 2026: "reloading loses the detailed information from each prior upload"). A scanned one, or one not adding up, is listed too, as "Not attached" for whoever moves excesses, until it is attached or its invoices are paid. It is also filed on the insurer's profile when it is read.
- **View** on each row shows the remittance again as just after reading it, from what was read, including the corrections typed in. Each invoice is checked again in Halaxy, so the buttons show what's left to do, and the steps of its last five runs are under "Earlier runs". The readings are kept for every PC in the Admin Note "UPC shared list: Remittance readings". A reading goes when its remittance leaves the list, and the oldest settled ones go first if the note grows too big.
- **Open PDF** on each row (the copy filed on the profile) and on the remittance shown.

## core 0.1.108, 9 Dec 2026 (beta)
- Moving an excess off the last fee on an insurer invoice (CH, 9 Dec 2026). Halaxy deletes an organisation invoice when its last fee is taken off, so the fee could not be billed back (UPC-38240). A £ 0.00 holding fee is now added first and deleted at the end ("Delete the fee and completely remove it"), also when a failure is put back. The fee is SF-FU-30 by default, set in Clinic settings (Remittances, Holding fee). If the holding fee can't be taken off, a task on the invoice says so.
- A change that could not be put back is no longer also reported as "put back as it was" when the invoice then had to be marked Issued again.

## Remittances 0.6.3, 9 Dec 2026 (beta)
- Retry (CH, 9 Dec 2026). Once something that failed has been put right in Halaxy, Retry checks every invoice on the remittance again. It keeps any corrections typed in, reads nothing again, and attaches the remittance where it's still missing. It then offers what's left: excesses to move, or the payment. It's offered whenever a remittance's invoices are shown. After an Apply it's the only button, so nothing is applied twice without checking again.
- An excess moved by hand in the meantime is found ("already moved") and recorded in the list, with the patient invoice it went to and "found moved ... (not by Remittances)" in its history. The list then follows that patient's payment as usual.
- CLAUDE.md: the Retry rule, for every script.

## core 0.1.107, 9 Dec 2026 (beta)
- Waits are said, with a countdown, instead of looking like a hang (CH, 9 Dec 2026). Every progress bar (the page bars, the bars in a page's title line and in queued rows) adds a line while the work is waiting:
  - **"Waiting 42 s to keep requests to Halaxy at a steady pace."** The 45-a-minute limit.
  - **"Halaxy is busy: carrying on in 2 min 40 s."** After Halaxy answers 429 / 502 / 503 / 504.
  - **"Next step in 4 s."** The few seconds between changes made without a person clicking.
- Waits of under 2 seconds aren't mentioned. `UPC.http.waiting()` and `UPC.http.hold(ms)` let a script show its own deliberate waits the same way.

## Booking fee 0.2.3, core 0.1.106, 9 Dec 2026 (beta)
- The fee wasn't being filled in, now fixed against the clinic's fee list (CH, 9 Dec 2026):
  - **Self-funded:** SF-IA-45 and SF-FU-30. IA-IA / FU-FU were a wrong guess on 7 Dec, so nothing self-funded was filled in. Both codes are now in Clinic settings: "Self-funded assessment fee" and "Self-funded follow-up fee".
  - **Insurers with a Neuro or Domiciliary fee beside the standard one** (Bupa: Bup-FU (AA361) and Bup-FU-Neu (AA355)): the standard one, unless the referral type says Neuro or Domiciliary. Bupa referrals had been getting "no single follow-up fee".
- Core: the Invoices report is asked for with every parameter Halaxy's own form sends. Since Halaxy 127.54, the shorter request got an error page ("Error deleting report"), which stopped Packages' session counts.

## Booking fee 0.2.2, Packages 0.3.5, 9 Dec 2026 (beta)
- A patient with a Bupa referral, seen privately before, was getting FU-FU (CH, 9 Dec 2026).
  - **Old referrals:** a referral over 6 months old that hasn't expired and has sessions left now stops the self-funded fee. Nothing is filled in, and the line says "... referral from ... is over 6 months old: choose the fee."
  - **Packages:** reads referrals from 2 years back (was 9 months), so such a referral is known.
- Nothing is filled in once someone has started typing in the fee box while the fee was being worked out.

## Portal fill 0.1.27, 9 Dec 2026 (beta)
- AXA changed its invoice form (live, 9 Dec 2026):
  - **New address:** it moved to `.../submit-invoice-updated/cima-new/`, so the form tab waited and the membership tab said the form hadn't opened. The form is now recognised by its content (the "Therapist" choice), wherever it is, and waited for while AXA draws it.
  - **Two newly required fields:** "If treatment took place in a hospital..." and "Referring Specialist or Clinical Practitioner..." are filled with "Not applicable" (AXA's own answer) unless something is there already.
  - **Outpatient:** now hidden by AXA, so it's ticked when present but no longer needed.

## Branding 3.0.4, 9 Dec 2026
- Select lists (Cancellation Reason and the like): the highlighted option's text is white on its purple; it stayed dark.

## Core 0.1.105, 9 Dec 2026
- Our pages hide Halaxy's page header with a stylesheet for as long as they are shown: on Patient List, Halaxy drew its header after our page opened, and it covered our title bar (Script settings).

## Core 0.1.104, 9 Dec 2026 (beta)
- Follow-up times (CH, 9 Dec 2026): since Halaxy's update of 8 Dec, a follow-up's typed date and time are read in the practice's own time zone, not Sydney's, so a review request for 10:30 UK went on the list for 21:30 UK (Review requests' check caught it). Follow-ups are now typed in the practice's zone. If Halaxy reads them in Sydney's zone again, the check says so and the next follow-up on that PC allows for it. Halaxy's list gives exact times with their offset ("2026-12-09T21:30:00+11:00").

## Branding 3.0.3, 9 Dec 2026
- Report tables' filter pop-ups and their option lists have a solid background: the table showed through them (Halaxy's new look makes the grid's background a faint tint).
- Halaxy's other counts (the Actions button on a patient, dropdown and group counts): white bold number on the clinic red, like the top bar's; the number was dark purple on red.

## Outstanding actions 0.5.8, 8 Dec 2026
- Its red button as Halaxy's rounded pill, without the square white backing (as the health check's in #251).

## Script settings 0.3.2, core 0.1.103, 8 Dec 2026
- Script settings: numbers and times typed into Clinic settings stay in their boxes when the page is drawn again. Opening the tab fetches the people list, and when it arrived a moment later the page was redrawn and anything typed in the meantime was lost (found through the Clinic settings test once the title bar animated).
- Core: our title bar shrinks smoothly again when pinned (0.2 s, as Halaxy's), now that the cause of the failed save is fixed.

## Core 0.1.102, Branding 3.0.2, 8 Dec 2026
- Branding: the clinic logo's row in the menu now grows to fit the logo on live Halaxy too: the menu's full-height column was shrinking it back to 2.5rem.
- Our pages' title bar stays above the page's own cards and tabs as it scrolls (it went under them on Script settings), and condenses once pinned like Halaxy's: a smaller title and buttons, less space, a soft shadow.

## Halaxy's new look, part 2, 8 Dec 2026 (core 0.1.101, Branding 3.0.1, Calendar controls 2.21, Health check 1.1.78, Accounts 0.1.2, and 23 scripts for button wording)
- Buttons in sentence case, as Halaxy's new look has them ("New task", "Check now"; CH, 8 Dec 2026); headings, tabs, columns and menu items stay in Title Case. Confirm pop-ups no longer turn their button into Title Case. `tests/check_scripts.py` checks buttons for sentence case.
- Our pages scroll like Halaxy's: the top bar (search) goes up with the page and our title bar with its buttons stays at the top (core's mountPage; Accounts' tabs sit after core's spacer).
- Calendar controls: Just me / All practitioners were missing: Halaxy's new toolbar keeps the loading wheel, Location and Practitioner together in div.cal-toolbar-end, so the old "next column" was gone. Placed after the wheel in either layout; the health check now looks for the wheel and Location.
- Health check: its red button as Halaxy's pill, without the square white backing; Branding no longer turns red buttons' text red on hover (Halaxy's now stay filled, so the text vanished).
- To do: its top-bar icon is a round button with a soft circle on hover, like Halaxy's new ones; its count stays on top of the bell's hover circle.
- Branding: one bar under the selected tab on Halaxy's page tabs (its own 3px bar in purple, without ours on top); Halaxy's new loading spinner in clinic purple (white on purple buttons).
- Versions: Appointment recorder 0.4.13, Bank statement 0.2.12, Cards on file 0.1.3, Schedule excess 0.2.4, Dictation 0.2.4, HTML source for emails 0.11, Feedback alerts 0.1.10, Forecourt lights 0.3.6, Insurer payments due 0.1.14, Invoice Funder 0.8.8, Missing details 0.2.11, Unpaid private invoices 0.3.1, Open-ended recalls 0.4.11, Outstanding actions 0.5.7, Packages 0.3.4, Patient forms 0.1.13, Portal fill 0.1.26, Ready to bill 0.4.17, Rebate sync 0.3.7, Record retention 0.1.5, Remittances 0.6.2, Review requests 0.5.21, To do 0.2.19.

## Authorisations 0.1.2, 8 Dec 2026
- Halaxy's new look heads the Appointment Record pop-up's groups ("2 x Attended") with h2, not h1; both are read. The health check had reported the pop-up as changed.

## Halaxy's new look, part 1, 8 Dec 2026 (core 0.1.100, Branding 3.0.0, To do 0.2.17, Calendar controls 2.20)
Halaxy's new look went live on 8 Dec 2026 (version 127.51): new colours, font and shapes; page structure, data and requests unchanged (health check clean). CH: keep Halaxy's new style, add the clinic's colours on top.
- Our pages (core's page kit): Halaxy's page title bar ("Tasks", "New task") is now a sticky bar above everything, which covered our title and Check Now; it's hidden while one of our pages is shown.
- Our menu items keep Halaxy's new label wrapper (div.mainmenu-sublink-label), so they match its own.
- Branding: Halaxy's new colour tokens (--vs-primary, --vs-focus, --vs-menu-*, ...) set to the clinic's colours; Halaxy's navy, violet and cyan written into about 470 of its rules recoloured in place, so every rule keeps its place; the calendar's selected view filled purple; one fixed count colour (red) on the top bar and our menu counts; the logo's row grows to fit the clinic logo; Halaxy's font by default (it suits its new sizes; the website font is still a choice in Clinic settings); Halaxy's own rounded buttons, fields, cards and pop-ups, menu marker and focus ring (in purple) instead of ours; status pills in Halaxy's new shape with the clinic's colours.
- A patient's name card: the name (and portal line, when there) centred against the photo, not pinned to its top; the Edit link centred too.
- To do: its top-bar icon is found again (Halaxy now draws icons as images, not font characters).
- Calendar controls: Halaxy's font, not its old one (Beatrice) written in.

## Remittances 0.6.1, 7 Dec 2026 (beta)
- Misread totals (CH, 7 Dec 2026: an AXA remittance for £ 290.00 read as £ 200.00).
  - **Correcting the total:** a scanned remittance's total, or one that doesn't agree with its lines, can be corrected (Change Total), like its lines.
  - **Blocked until it adds up:** nothing is attached or applied until the lines add up to the total. The note says "The lines add up to £ x and the total is £ y: correct them from the paper copy before attaching or applying."
- Reading a remittance again (CH, 7 Dec 2026: overwrite, don't duplicate). It is the same remittance when the insurer and reference match; with no reference, when the date and invoices match.
  - **The list:** keeps one row, renamed if its total was corrected, with "Read again" in its history.
  - **Invoice copies:** brought up to date in place (title and comment), keeping the deposit note. A different file under the same name is still attached as well, with a task to check it.
  - **Profile copy:** already brought up to date by its reference.

## Remittances 0.6.0, Schedule excess 0.2.3, core 0.1.99, 7 Dec 2026 (beta)
- Held excess (CH, 7 Dec 2026). For when the insurer charged the patient the wrong excess and the patient hasn't paid it:
  - **Hold Excess:** in Accounts > Remittances, on a remittance whose excess the patient still owes. It takes effect at once, with Undo. The row shows "Excess held" (Waiting) and the history says who held it. If a card payment is already scheduled on that invoice, the page says to cancel it.
  - **Schedule excess:** refuses a held excess ("This excess is held ... Release it in Accounts, Remittances first.").
  - **Move Back** (whoever may move excesses, after one confirm with the amount): the patient fee's rebate is raised and the amount billed to the same insurer invoice as a new line with the fee's date. The line the insurer already paid isn't touched; an Issued invoice is set Active for the change and Issued again. Refused with nothing changed if the patient invoice owes less than the amount. A step refused part way is put back (a task if that fails). The hold clears, and the remittance then waits for the insurer's money as usual.
  - **Reading a later remittance:** a line for that insurer invoice says "Excess on UPC-... held."
  - **Release:** takes the hold off.
- Core: `UPC.rebate.back` (moving part of an excess back to the insurer).
- Not yet seen on a real corrected remittance: the corrected line is still shown as Check; its deposit is applied with Apply Payment once the excess is moved back.

## Unpaid private invoices 0.3.0 (was Old balances), Accounts 0.1.1, Health check 1.1.77, 7 Dec 2026 (beta)
- Old balances becomes Unpaid private invoices (CH, 7 Dec 2026: "all unpaid, oldest first").
  - **What's listed:** every unpaid invoice billed to a patient, whatever its age, oldest first.
  - **Cards by age:** Over 6 Years, Over 4 Weeks, Between 1 and 4 Weeks, This Week.
  - **Insurer invoices:** these are for Ready to bill and Insurer payments due. Only those over 6 years old are still listed here, so they can be written off.
  - **Unchanged:** Write Off (one, or the ticked ones, queued) and who can use it (the Old balances setting).
- Accounts: its tab is Unpaid Private Invoices; the health check names it so too.

## Accounts 0.1.0, Health check 1.1.76, 7 Dec 2026 (beta)
- New: one Accounts item under Finances (CH, 7 Dec 2026) in place of Ready to bill, Remittances, Bank statement, Insurer payments due and Old balances.
  - **The menu:** their own items leave the menu; Accounts shows the sum of their counts and opens the first page this person has.
  - **Tabs:** across the top of each of those pages, one per page this person has, each with its count.
  - **Who has which:** each page's own Clinic setting, as before (Remittances is for everyone). A page someone doesn't have, or one switched off, has no tab.
  - No requests of its own. Switched off in Script settings, the separate menu items come back.
## Remittances 0.5.0, core 0.1.98, 7 Dec 2026 (beta)
- Attached and filed as soon as it is read, whoever reads it (CH, 27 Nov 2026). A typed remittance that adds up is attached to every matched invoice and filed on the insurer's profile straight away. A scanned one, or one that doesn't add up, still waits for Attach after its numbers are checked against the paper copy. The "Attach the remittance" tick box is gone.
- The list (CH, 7 Dec 2026: "an action shows as outstanding until an invoice is marked as fully settled"). Every remittance read stays listed until it is settled, in three cards under the reader:
  - **For You:** excess to move and invoices to check (for whoever may move excesses), deposit ready to apply (for whoever may apply deposits).
  - **Waiting:** money not in the bank yet, or a patient still owing the excess that was moved to them.
  - **Settled:** the insurer invoices and the patients' excess invoices all paid (last 90 days).
  - Each row: insurer, payment date, reference, total, invoices, status and history (what was done, by whom, when), with Open to read it again from the profile.
  - Where each stands comes from the Unpaid Invoices report and the profile's deposits: checked on opening the page (if the last check is over 10 minutes old), after reading or applying, with Check Now, and every 3 hours by one PC in the background while any is open. Shared by every PC in the Admin Note "UPC shared list: Remittances".
- The menu shows a count of the remittances for you.
- History on the copy filed on the profile: "read 07-Dec-2026 by ...", each excess moved, and the deposit applied, with the person's full name.
- Permissions in Clinic settings (Per person): "Move remittance excesses to patients" and "Apply insurer deposits to invoices" (core 0.1.98). Everyone until the clinic saves them. Without them the excess and deposit buttons aren't shown.
- With nothing to fix, the button is now Apply Payment.

## Booking fee 0.2.1, 7 Dec 2026 (beta)
- Self-funded fees: the clinic's codes are IA-IA and FU-FU, not SF-IA / SF-FU as first built, so self-funded patients got no fee (CH, 7 Dec 2026). The assessment and follow-up fees are now found in the fee list (Self-Funded, current, IA / FU in the code, not a package; IA-IA / FU-FU when there is more than one).

## Appointment recorder 0.4.12, 4 Dec 2026 (beta)
- The "Microphone Not Working" pop-up before the session notices the microphone coming back without Check Again (CH, 4 Dec 2026).
  - **Plugged back in:** checked about 1.5 s after a device is plugged in.
  - **Coming back by itself:** checked every 20 s while the pop-up is up (and on coming back into view). These checks don't sound the alarm again.
  - **Heard:** the pop-up closes and "Microphone working." shows. Check Again still works as before.

## Appointment recorder 0.4.11, 4 Dec 2026 (beta)
- The microphone checked before the session (CH, 4 Dec 2026: most of the subjective assessment is at the start of a session, so a dead microphone must be found before it).
  - **When:** a clinical note is open in view, nothing is recording on this PC, and the microphone hasn't been checked or used for 10 minutes (shared by the tabs). Checked on opening, on coming back into view, and once a minute while it stays open.
  - **The check:** 2 s of listening in the background. A working microphone always sends a little room noise, so nothing at all means it isn't working. It tries once more first, as opening it may wake it.
  - **If it isn't working:** the "Microphone Not Working" pop-up ("The microphone isn't picking anything up: unplug it and plug it back in.") and the alarm on that PC, with Check Again; a check that hears sound closes it.
  - **Can't tell** (Firefox not letting the page listen, no microphone permission yet): nothing is said.
  - Recording that hears sound counts as a check.
- The sound maker is shared by the recorder window and the note page.

## Appointment recorder 0.4.10, core 0.1.97, 4 Dec 2026 (beta)
- No sound alarm (CH, 4 Dec 2026: with only the visible warnings, a colleague didn't notice the microphone wasn't picking anything up, and didn't unplug and replug it; it must be hard to ignore).
  - **The problem:** a dead microphone (nothing at all for 3 s: a quiet room still sends a little noise; now at once, before the three reopening tries), "No sound" (30 s of quiet), "unplug it and plug it back in", or no microphone found.
  - **While it lasts:** the recorder window sounds an alarm on that PC, again every 10 s, and after a minute a longer one every 5 s. Every Halaxy tab on that PC shows a "Microphone Not Working" pop-up: "The microphone isn't picking anything up (recording <patient>): unplug it and plug it back in." OK hides the pop-up in every tab for a minute.
  - **It stops** when sound comes back or the session is finished.
  - **The sound:** short low beeps, C then A, as loud as the Alerts sounds and unlike the other sounds. The finish-time chime and the alarm share one way of making sounds (kept once made).
- Clinic settings (core 0.1.97, Appointment recorder): "No sound alarm", on or off (on). Off silences the alarm; the pop-up still shows.

## Appointment recorder 0.4.9, 4 Dec 2026 (beta)
- Finish-time chimes as loud as the Alerts sounds (CH, 4 Dec 2026: background music plays in the consultation rooms, so the arrival chime's level is right and quieter would be too quiet). They go through the same limiter, with the same bell-like tone (triangle plus a soft octave), but keep their own falling notes, G then E: once 10 minutes before, twice 5 minutes before.

## Appointment recorder 0.4.8, core 0.1.96, Health check 1.1.72, 3 Dec 2026 (beta)
- Finish time and chimes (CH's design, 3 Dec 2026; heidi-recorder.md "Finish-time chimes"). The recorder window shows "Finish by 10:50 (full time 10:55)" under the timer (the full time only when it differs), and "Running n min over" once past it. Soft chimes play 10 and 5 minutes before, only on that PC; one already long past when the session starts is skipped.
  - The finish time is worked out at Start (Continue Recording: from the first start). It uses the practitioner's appointments today (one calendar read for them alone), this patient's nearest the recording's start, and their next booking.
  - Booked length is the calendar entry's end minus its start. Started 5 minutes or more late, the cause is decided in this order. Arrived marked late (core notices it): the patient's. Marked in time: the practitioner's. Not marked: the practitioner's if their previous recording on this PC ended after this booked start, else the patient's.
  - Finish by is the booked end when on time or the patient was late. When the practitioner was late: full time if the next booking isn't delayed, else half the lost time given back (at most 5 minutes), or up to the next booking's start if later, never past full time.
- Clinic settings (core 0.1.96, Appointment recorder): chimes on or off, the two chime times (10 and 5 minutes), late from 5 minutes, at most 5 minutes given back.
- Health check: the calendar data check lists Appointment recorder.

## Booking fee 0.2.0 (new), Packages 0.3.2, core 0.1.95, Health check 1.1.75, 3 Dec 2026 (beta)
- New script, Booking fee (Calendar group; CH, 3 Dec 2026): in the appointment form, once a patient is chosen and the fee is still empty, it fills in the fee, with a line under it saying why: a package with sessions left: SF-FU-Package; one valid referral (dated in the last 6 months, not expired, sessions left or no limit): that insurer's assessment fee when nothing has been used or booked on it, else its follow-up; otherwise SF-FU if the patient attended in the last 3 months, else SF-IA. Two referrals, a package and a referral, a referral with no sessions left, or no single matching fee: nothing filled in, and the line says why. An online booking's 2a. / 2b. type is cleared when a referral's fee is filled in. Never changes a chosen fee, never saves.
- Clinic settings: "Fill in the fee when booking" (on), "A new assessment when not seen for" (3 months).
- Booking fee, online 2a. / 2b. bookings (CH, 3 Dec 2026): with the clinic setting "Set the fee on online 2a. / 2b. bookings" on (off to start), one PC at a time (claimed in "UPC shared checks: Online bookings") sets the fee on each future one with no fee and clears its type, through Halaxy's own edit form, then reads it back: 2a. gets the insurer's assessment fee, 2b. its follow-up fee, only when the patient has exactly one open referral (dated in the last 6 months, not expired, sessions left) and no package, and the referral's use matches (2a. with nothing used yet, 2b. once started). The appointment comment gets a stamp ("Booking fee" / "- Online booking: fee set to ..., appointment type 2a. removed"). Anything else becomes a task on the patient for the person in "Online bookings needing a fee" (Who gets tasks), saying why. Each booking is handled once.
- Packages: `upcPackages.forBooking(patient, at)` for Booking fee. Extend uses Halaxy's date picker (CH, 3 Dec 2026: a standing rule, now in CLAUDE.md).

## Packages 0.3.0, core 0.1.93, 3 Dec 2026 (beta)
- Referral appointments get a calendar badge too (CH, 3 Dec 2026): "[3/5]", or "[3]" for a referral with no limit. From Halaxy's Referral report (the used count, which includes what the clinic adds by hand, and the limit) for each patient's latest referral per insurer in the last 9 months, and the insurer appointments since its date: booked ones are numbered after the used count, attended ones back from it.
- The counts are shared (CH, 3 Dec 2026: lighter on Halaxy): one PC works them out every 30 minutes (Invoices report, Referral report, calendar) and shares the result through UPC scripts (settings), "UPC shared list: Session counts" (no names); the other PCs read it. A sidebar for an appointment the counts don't know yet works them out again and shares them.
- Core: `UPC.reports.referrals(start)` (Contact > Referral report, type 14).

## Authorisations 0.1.1 (new), Health check 1.1.74, 3 Dec 2026 (beta)
- New script, Authorisations (Billing group): in the appointment sidebar's claim section, under Expiry, "This appointment" (session n of the authorised number), "Booked" and "Left" (CH, 3 Dec 2026, after the package count). Used is Halaxy's own "(x / y appointments attended)", which the clinic raises by hand for each billable non-attendance, or the pop-up's attended list if that is ever higher; booked and this appointment's place come from the count's Appointment Record pop-up. Prior appointments on the referral are counted.
- Warnings: a session beyond the authorisation (also shown on the referral's other appointments when a booking is beyond it); an appointment after the referral's expiry.
- No requests: everything is in the sidebar Halaxy draws. If the count or the pop-up changes, the health check is told.

## Packages 0.2.0, core 0.1.92, Calendar controls 2.19, 3 Dec 2026 (beta)
- Packages: "Don't Count This DNA" / "Count This DNA" on a DNA package appointment, and "Extend" on the package (pick a new expiry), for the people in the new clinic setting "Extend a package or excuse a DNA" (Script settings, Per person; nobody until set). Each is a stamped line, with the person's full name, in an Admin Note on the patient ("UPC packages"), which the count follows (CH, 3 Dec 2026). An extended expiry is marked "extended".
- Packages: the calendar badge "[3/5]" (session number of the package's size) on each package appointment, worked out when the calendar is open in a tab being looked at (at most every 30 minutes per PC); Calendar controls draws it before the patient's name, as it does Missing details' warning sign.
- Packages: the section comes back if Halaxy redraws the sidebar for the same appointment.
- Nothing is shown on the patient's page (CH, 3 Dec 2026).

## Packages 0.1.0 (new), core 0.1.91, Health check 1.1.73, 3 Dec 2026 (beta)
- New script, Packages (Billing group), replacing the paper package card (CH, 3 Dec 2026; design in the project's packages.md). In an appointment's sidebar, after Fees and laid out like Halaxy's claim section: the package's size, start, which session this appointment is, booked, left, and the expiry with "(used / size sessions used)".
  - A package starts at SF-IA-Package-5 or SF-FU-Package-5 (the number is the sessions; that appointment is session 1); SF-FU-Package appointments after it are its sessions. Attended and did not attend use a session; cancelled and rescheduled don't; booked ones count as booked. A new package fee starts a new package. Expiry: clinic setting "A package expires after" (4 months).
  - Warnings: a session beyond the package, a session after it expired, expired with sessions unused, a new package started while the last had sessions unused, a normal self-funded fee while sessions are left, a package follow-up with no package before it.
  - Worked out each time from Halaxy's Invoices report (one request) and the calendar, joined by invoice; kept 30 minutes on the PC; never stored. Reads only.
- Core: `UPC.reports.feeLines(start, stop)` (Invoices report, Finance type 18, fees view); clinic setting `packages.expiryMonths`.
- Health check: knows the Packages script.

## Patient forms 0.1.12, Appointment reminders 0.1.1, 3 Dec 2026 (beta)
- Online bookings (CH, 3 Dec 2026: a next-day online booking didn't appear in Patient forms, even after Check Now). Halaxy marks every online booking isRequest, with requestStatus "Booked" once accepted; both scripts left out every isRequest appointment. Now, as Outstanding actions already did, only requests still pending, rejected or declined are left out, so accepted online bookings get their forms, reminders and Halaxy reminder fixes.

## Appointment recorder 0.4.7, 3 Dec 2026 (beta)
- Continue Recording after Heidi's note: Heidi wrote the new note but it never went into Halaxy; the note stayed on "Sending Heidi's note to Halaxy" (CH, 3 Dec 2026). Each tab remembered the recordings it had taken and inserted a note for, so a note isn't put in twice, and Continue Recording keeps the same recording, so the new note was taken for the old one and dropped. Now remembered per note. 0.4.4's test accepted the step ending without the note going in (the test's recordings can't be joined); the test now sends the second note and checks it goes in.

## Alerts 1.1.0, core 0.1.90, Health check 1.1.72, 3 Dec 2026 (late arrivals)
- A patient marked arrived after the appointment's start now gets Halaxy's arrival toast, and the chime, on the practitioner's PCs (CH, 3 Dec 2026). Halaxy sends nothing at all for those (no toast, not even its "appointment" message; CH's logs, 3 Dec 2026).
- Core (`UPC.arrivals`) spots them in the calendar data already being read, with no requests of its own: within about 30 seconds with the Calendar open, otherwise within 2 minutes (Outstanding actions). Once per PC, in every tab; not for arrivals Halaxy announced itself, nor for an appointment first seen already arrived.
- Alerts shows them with Halaxy's own toast (`showToast`, map marker icon), so they look the same and the chime plays (whether or not the chime is on, the toast shows, as Halaxy's does).
- Health check: Halaxy's arrival toast pieces (`showToast`, `Hk.PushNotification.onResponseType`, the toast template and container) on the Calendar.

## Appointment recorder 0.4.6, Dictation 0.2.3, 3 Dec 2026 (beta)
- Recorder: a microphone that stops sending sound is reopened by itself, in the same file (CH, 3 Dec 2026). On the PCs the USB microphone sometimes sent nothing on the first recording, and after unplugging and plugging it back in the recording had to be restarted. It is reopened after 3 s of pure digital silence (a working microphone in a quiet room still sends a little noise), or a track Firefox has ended or muted: every 5 s for three tries, then every 20 s. After three tries the window and the note say "No sound from the microphone: unplug it and plug it back in." Unplugged: the PC's default microphone meanwhile, if there is one. Plugged back in: the microphones change, and the one chosen is reopened, found by name if its id changed. No restart. The ordinary "No sound" after 30 s of quiet is unchanged.
- Heidi window: closes 5 s after a failure ("too short", refused) instead of 20 s, and Heidi's own "leave this page?" no longer keeps it open (CH, 3 Dec 2026: after "too short" it stayed open). The same for every time it closes itself.
- Dictation: a snippet of pure silence says "no sound from the microphone" and closes the microphone, so the next press opens it afresh.

## Branding 2.11.0, 3 Dec 2026 (purple row hover)
- The row under the mouse is a faint purple again in every table and list (CH, 3 Dec 2026, back from grey): our tables, Halaxy's lists and the report pages' filter tables.
- No highlight in a patient's sent emails: each email is laid out in tables, and the highlight recoloured the email under the mouse.

## Dictation 0.2.2, 2 Dec 2026 (beta)
- "Sound cleaning" tick box on the Dictation Test page (on by default): off, dictation opens the microphone without Firefox's echo cancelling, noise reduction and level evening, to compare with the room microphone (CH, 2 Dec 2026: it sounds distant and mildly echoey; Clinic vocabulary took Whisper Base from 55% to 77% of words right, 8 of 14 phrases fully right). Results say ", no cleaning". Dictation only; recordings for Heidi are unchanged.

## Dictation 0.2.1, 2 Dec 2026 (beta)
- CH's Test Phrases run with the consultation rooms' microphones (the way it will be used; his first trial used a headset): Whisper Base and Moonshine Base each got about 55% of words right, with the anatomy mostly wrong.
- Clinic vocabulary (on by default; a tick box on the Dictation Test page): Whisper is given a list of likely terms before it writes (its prompt), which steers it to those spellings. Transformers.js has no prompt option for Whisper, so the starting tokens are passed to generate (`<|startofprev|>` words `<|startoftranscript|><|notimestamps|>`) and only what follows is decoded. If that fails, or the result repeats the list (three or more of its terms in order), the plain run is used; the page says so and the result's model shows ", vocabulary" when it was used. Moonshine has no prompt. In notes too.
- Play on each test result plays exactly what the model was given (16 kHz), to judge the microphone's sound.
- "lumber" is now put right to "lumbar" (0.2.0 had it on the list of real words to leave alone).

## Dictation 0.2.0, Health check 1.1.71, 2 Dec 2026 (beta)
- Dictation in clinical notes (CH, 2 Dec 2026). Hold ` where the words should go and speak, then let go. A badge over the note shows the place: a microphone while listening, an hourglass while writing. You can keep typing; the words go in at the badge as one step for Undo. Hold again before the last is written and it queues. A quick tap types `. This works in the note's own editor while it can be edited, not in emails, letters, pop-ups or a published note.
- Whisper Base is the default model (CH's trial, 2 Dec 2026: the best anatomy, about 5 s each on a clinic PC). The model chosen on the Dictation Test page is used in notes on that PC. It loads when a note is first clicked into, on a PC that has dictated before, or at the first press, and is let go after 30 minutes unused.
- Sound from 0.3 s before the key and 0.25 s after it is kept, so the first and last words aren't clipped. The microphone stays open 2 minutes after the last use, through an AudioContext instead of MediaRecorder.
- Clinic words: the models' near misses of anatomy and physio terms are put right against a list ("iliac Christ" to iliac crest, "supraspinator" to supraspinatus, "extensor digitorum longer" to longus, "Mcmurrays" to McMurray's). Rules: at most a quarter of the letters differ, and one letter in short words; never a word's other form ("fibular", plurals); nothing with a number ("L5"). Opposites a letter apart (abductors and adductors) are both on the list, so neither becomes the other, and a word as near to two terms is left as heard. UK spellings (programme, paraesthesia, mobilisation). A short snippet loses its full stop, a snippet mid-sentence starts in lower case, and labels like [BLANK_AUDIO] are dropped.
- Dictation Test: a Test Phrases card (14 phrases, said one at a time and scored), Scores per model (phrases, all right, words right, average time), and a Heard column showing what the model wrote before the clinic words.
- Health check: on notes, the editor's markers and view that Dictation uses.

## Text boxes 1.4, 2 Dec 2026 (beta)
- "- " lines in clinical notes (CH, 2 Dec 2026: kept as "- " text rather than the editor's bullets, so notes match the clinic's and Heidi's and survive copying into portals and reports), as in Task stamps' boxes: Enter on a "- " line starts the next with "- ", Enter on an empty "- " ends the list (the "- " goes), Shift+Enter is a plain new line, Backspace on an empty "- " takes it off. Lines after a line break count too. Only the note's own editor: not emails, letters or a pop-up's editor on the note page.

## Text boxes 1.3, Appointment recorder 0.4.5, Health check 1.1.70, 2 Dec 2026 (beta)
- Text boxes: rich text editors everywhere in Halaxy show every toolbar button, wrapping onto a second row, instead of hiding some under "Show more items" (CH, 2 Dec 2026). The editor's grouping is switched off once it is made (CKEditor 35.2.1 can't be set up that way afterwards).
- Text boxes: single spacing (CH, 2 Dec 2026). Halaxy has two kinds of note editor (recon 2 Dec 2026): notes made now use Halaxy's own line (customParagraph, saved as `div.ck-customParagraph`), already single-spaced; older notes have Single space / Double space in the paragraph menu (`div.single-spacing` / `p`), and there Enter after a single-spaced line gave a double-spaced one (the editor treats that menu as headings). Now Enter keeps it single (one step for Undo), and an empty editor of that kind starts single-spaced when typing starts. Text a note loads with is left as it is.
- Appointment recorder: Heidi's note goes in as the note's own single-spaced lines, one per line, whichever kind of editor the note has (found by asking the editor how it reads each), with an empty line between sections. Section headings are bold: short lines ending in a colon ("Subjective:", "Past medical history:"), lines already all bold and headings. List points become "- " (or "1. ") lines, as the clinic writes them.
- Health check: the editor check also looks for the toolbar's grouping (Text boxes) and, on notes, a single-spaced line the recorder can use.

## Appointment recorder 0.4.4, 2 Dec 2026 (beta)
- Continue Recording after Heidi's note is in (CH, 2 Dec 2026): Finish now sends the whole recording to Heidi again, its parts joined as one file, as a new Heidi session, and the note, which already has Heidi's first note, asks Replace, Add Below or Cancel. Before, the old "Heidi's note added" stayed and the longer recording wasn't sent. In Halaxy the new part is added as ", part 2" beside the first.
## Dictation 0.1.1, 2 Dec 2026 (beta)
- The speech model loads (CH, 2 Dec 2026: "no available backend found", a module from a blob: address). Halaxy's pages allow scripts only from https addresses, and Transformers.js loaded its engine from its own cached copy at a blob: address; that copy is now off, so the engine loads from jsDelivr. Models are still kept in Firefox's cache after their first download.

## Appointment recorder 0.4.3, 1 Dec 2026 (beta)
- Start opens Heidi's window a moment (1.5 seconds) after the recorder's, not at the same instant (CH, 1 Dec 2026: on the PCs the two came out each at the other's size, a small Heidi window and a large recorder window with parts left unpainted). Needs pop-ups allowed for Halaxy; otherwise Finish opens Heidi as before.

## Dictation 0.1.0, Appointment recorder 0.4.2, Health check 1.1.69, 1 Dec 2026 (beta)
- Dictation (new, a trial; CH, 1 Dec 2026: dictate into the note with the ` key, as in Heidi). Patients > Dictation Test: choose a model (Moonshine Tiny or Base, Whisper Base or Small, English) and Load Model, then hold ` in the text box (or Hold to Dictate) and speak; letting go writes the words where the cursor was, and Results shows how long the speech was and how long writing took. A quick tap types `. Speech to text runs on this PC (Transformers.js 4.3.2 in a worker; each model downloads once from Hugging Face and is kept in Firefox's cache); no audio or text leaves the PC and there is no key (CH agreed to an on-PC model writing into the record). The microphone is the Appointment recorder's choice on the PC. If it is quick and accurate enough, the same goes into clinical notes next.
- Appointment recorder: "In Halaxy From Other PCs" on Patients > Recordings says "Checking..." while Halaxy's copies are read (it said "None.").
- Health check: knows the Dictation script.
- Tests on GitHub: the browser install is tried up to 3 times (Ubuntu's package servers failed mid-download twice in an hour).

## Appointment recorder 0.4.1, 1 Dec 2026 (beta)
- Heidi's note is picked up in a narrow Heidi window (CH, 1 Dec 2026: only once the window was made bigger). There Heidi doesn't show the note, so its page never fetched it and the step never saw it. From 12 seconds after the upload, the step asks Heidi for the note itself every 5 seconds, the way Heidi's page does (its own headers and sign-in), whatever the window's size.
- Presses on the cover over Heidi stay on it (CH: a press anywhere on it closed Heidi's upload box, which Heidi closes on a press outside it).
- Tests: the starter test's "key expiring within 30 days" now uses a date 10 days ahead (its fixed date, 1 Dec 2026, had become today and read as expired).

## Appointment recorder 0.4.0, Health check 1.1.68, 27 Nov 2026 (beta)
- Recordings made on another PC (CH, 27 Nov 2026: a PC didn't know a recording for the note was already in Halaxy). The copies on the recordings organisation are read from its page in one request (each file's card shows its title and comments) and kept for two minutes for every tab on the PC; only those this PC doesn't have are shown.
  - Note page, when this PC has nothing for the note: "Recorded 45:01 on another PC", In Halaxy, with Continue Recording (within 12 hours), Send to Heidi and Download Recording.
  - Patients > Recordings: a second card, "In Halaxy From Other PCs" (recorded, length, patient, practitioner, note, kept until), with Download and Send to Heidi.
  - Any of these first copies the recording from Halaxy onto this PC, then goes on as for one made here. Continue Recording carries on the same recording as its next part (", part 2" in Halaxy), and Heidi gets the parts joined as one file.
  - Lengths come from each copy's comment, which has given each part's length since 0.2.0.
- Health check: the recordings organisation's file cards still show the recorder's comments.

## Core 0.1.89, Branding 2.10.1, 27 Nov 2026 (pills match Halaxy's status tags)
- Our pills (`UPC.ui.page.pill`: "In Halaxy", "Waiting for Heidi's note", row results on the list pages) are built as Halaxy's own status tag (`span.status-badge`, as on "Draft" or "Paid in full"), so they share its shape, size and colours: done green, not changed rose, queued and info purple. Amber (needs a person) is ours, in the same style, in Branding's palette. Ours stay in sentence case, not Halaxy's capitals (CH, 27 Nov 2026).
- Each pill also carries `upc-pill-<kind>` (ok, err, wait, info, warn) for code and tests, whatever it looks like.

## Appointment recorder 0.3.9, 27 Nov 2026 (beta)
- The Heidi window closes once its note is in Halaxy, after an error (20 seconds; the message is on the note) or on Cancel (CH, 27 Nov 2026: a new window opened with each recording, as notes are opened in new tabs and a tab can't find a window another tab opened). Each recording has its own window: opened and made ready at Start, used at Finish, then closed. One made ready but never used closes after two and a half hours.
- In a narrow window Heidi shows a "Session type" sheet (Transcribe, Dictate, Upload file) instead of its menu; Upload file is now found there by its words, and the upload box by what it accepts (CH, 27 Nov 2026: the step stopped there). The window is no longer resized from Heidi's side (on the PCs it left the page drawn in part of the window).

## Patient forms 0.1.11, core 0.1.88, Health check 1.1.67, 26 Nov 2026 (beta)
- Clinic-wide template copies (CH, 26 Nov 2026: only CH's login can open the email templates, and he is away for two weeks in January; Halaxy's filled-in wording uses the signed-in user's own appointments, so other logins rarely get the right date). Whenever a login that can read a template finds it changed, core saves it as a file on "UPC scripts (settings)" ("Template copy <id>", the old copy deleted). A login that can't open the template page uses that copy, so other logins send forms, reminders and recalls from the exact template. Patient forms refreshes the copies of its three templates and the recall template once a day on a login that can. A copy that can't be saved is reported once a day.
- Health check: the template page check skips the copies' entries.

## Patient forms 0.1.10, core 0.1.87, 26 Nov 2026 (beta)
- Logins without Settings access (CH, 26 Nov 2026: a late booking at 15:05 had no form by 16:25). The template page sends such a login on to General Settings, so every try failed, quietly, as "temporary", and kept resetting the retry time, so Check Now on CH's login didn't get a turn either. Core (UPC.templates) now says when a login can't open the page; Patient forms then uses Halaxy's own filled-in wording (/communication/template/render, as the Send Patient form pop-up gets it), but only when it has this appointment's date in it (Halaxy fills in the patient's next appointment). Otherwise that login leaves forms and reminders to a login that can, for an hour, and the page says so.
- Check Now tries failed forms and reminders again at once.
- A temporary failure is reported after 30 minutes (was 2 hours), and the page shows why a form or reminder isn't sent yet.

## Appointment recorder 0.3.8, 26 Nov 2026 (beta)
- Heidi's note goes into Halaxy single-spaced (CH, 26 Nov 2026: each line was its own paragraph, which Halaxy shows double-spaced): a section's lines go in one paragraph with line breaks, as Shift+Enter types them, and each section ("Subjective:", "Plan:", or a bold heading) starts a new paragraph. An empty note is replaced, so no empty line is left above.
- The cover over Heidi's window takes clicks again (CH: the upload box behind it could be clicked, and Close did nothing; Heidi's dialogs turn clicks off for the rest of the page, the cover included). It has no Close while waiting or after an error: the window stays open and gets ready again by itself. Stop stays while a recording is being sent. "Ready for the next recording. Keep this window open."

## Appointment recorder 0.3.7, 26 Nov 2026 (beta)
- Heidi gets ready before the recording comes (CH, 26 Nov 2026): when its window opens at Start, and again after each recording, it starts a new session and opens Upload session audio, then waits ("Ready for the recording from Halaxy"). At Finish the recording only goes into the upload box. If the box has gone meanwhile (the window was used, or Heidi signed out), the steps are done then as before. Getting ready is tried again a minute later if Heidi isn't ready (up to 5 times).
- Heidi making no note from a recording with too little speech ("The transcript was too short to create a note"; CH, 26 Nov 2026) is said on the note at once ("Heidi made no note: the recording was too short. Check the microphone and its sound level."), instead of waiting up to 20 minutes. A consult note Heidi marks as failed is said too. The pill for any step without a note reads "No Note from Heidi" (was "Not sent to Heidi"). After an error the Heidi window gets ready again by itself after 20 seconds.

## Appointment recorder 0.3.6, 26 Nov 2026 (beta)
- One Heidi window, kept open and reused (CH, 26 Nov 2026: Heidi is slow to load). Start opens it as well as the recorder, so Heidi loads during the appointment (Firefox may allow only one window per press unless pop-ups are allowed for Halaxy; then Finish opens it). After a note is in, the window stays on Heidi, uncovered, and the next recording only presses New session there. A window already on Heidi is never reloaded.
- One recording at a time in it: another sent meanwhile waits ("Queued for Heidi") and goes when the window is free. A session the window has used is never used again. Stuck for half an hour, the window is closed and the next recording opens a fresh one.
- Closing or reloading the Heidi window mid-step asks first (Firefox asks only in a window that has had a click).
- The recorder window closed while recording (Firefox doesn't ask in a window that hasn't been clicked): a pop-up in Halaxy says so at once, with Continue Recording (the same recording, on the note) or Open Note, and Leave Stopped. The recording is marked stopped straight away rather than after a minute.

## Appointment recorder 0.3.5, 26 Nov 2026 (beta)
- Heidi step: Transcribe's menu is pressed only once it is active, and again if it didn't open (CH, 26 Nov 2026: "Upload session audio did not appear"; using the empty session Heidi opens, the step reached the menu while Heidi was still loading and the press was lost). If it still doesn't appear, the message says how the menu was (missing, not active, not opening) and how often it was pressed. The item is also found by its words.
- A PC whose loader is older than 1.5.0 (which doesn't run on Heidi) now says so on the note, with how to update it, instead of asking to sign in to Heidi (CH, 26 Nov 2026: Tampermonkey had not yet fetched the new loader on a PC). Otherwise the note says "Waiting for the Heidi window (sign in there if Heidi asks)".

## Appointment recorder 0.3.4, 25 Nov 2026 (beta)
- Start Appointment did nothing when a window of the recorder's name was still open on Heidi (CH, 25 Nov 2026: up to 0.3.2 the recorder window itself went to Heidi; a page can't write into another site's window, and the error was swallowed). That window is now brought back to a blank page and used. If it can't be, Start says to close it, and any other failure to start is said and passed to the health check. Another appointment recording on this PC is said too.
- Each recording has its own Heidi window, so finishing the next appointment while Heidi is still writing the last one's note doesn't take over its window.

## Appointment recorder 0.3.3, 25 Nov 2026 (beta)
- One tab at a time, for sure (CH, 25 Nov 2026: each recording was attached two or three times, and Halaxy's profile then showed 3 new files where one was expected). Every open Halaxy tab hears "finished" at the same moment, and the tabs' shared lock could let two through at once. Uploads, the 2-day clean-up, starting the Heidi step, opening the note and putting Heidi's note in now use Firefox's own lock between tabs (Web Locks), and a tab skips a recording another tab has already attached.
- Heidi in a full-size window of its own (CH, 25 Nov 2026: "Upload session audio did not appear"; the small recorder window still went to Heidi, as Firefox on the PCs ignores resizing, and Heidi draws a narrow window without that item). Finish opens it at once, from the press itself, at 1100 by 820, and the recorder window closes as before Heidi.
- A tab running an older version (open since before an update) leaves this work to the newer one. A third copy came from a tab still running 0.1.0 ("undefined" in its title); the 2-day clean-up deletes it like the others.

## Appointment recorder 0.3.2, 25 Nov 2026 (beta)
- Heidi step: the window is made Heidi's full size (1100 by 820) before it leaves Halaxy, and again by Heidi's side if still narrow (CH, 25 Nov 2026: after Finish the small recorder window went to Heidi, which draws a narrow window without the Transcribe menu, so "the new session (no menu) did not appear"; Firefox stops Halaxy resizing a window once it is on another site). Transcribe's menu is also found by its name, and the message gives the window's width if it is still missing.

## Appointment recorder 0.3.1, 25 Nov 2026 (beta)
- Heidi step: Heidi opens on a new, empty session of its own, where New session does nothing, so the step waited for a new session that never came (CH, 25 Nov 2026: "the new session did not appear"). It now uses that session when it was started in the last few minutes, and presses New session otherwise. If a session still doesn't appear, the message says what was missing.

## Appointment recorder 0.3.0, Loader 1.5.0, Starter 1.0.1, Health check 1.1.66, 25 Nov 2026 (beta)
- The Heidi step (CH, 25 Nov 2026; plan in the project doc heidi-recorder.md). After Finish Appointment the recorder window goes to scribe.heidihealth.com, starts a new session and gives Heidi the recording as one Ogg file through Upload session audio, then waits for Heidi's completed note and puts it into the Halaxy note (Halaxy's editor, with Undo). A note with text asks: Cancel, Add Below or Replace. The Heidi window closes itself. Heidi's note is kept on the PC only until it is in the Halaxy note.
- The note's editor is covered from Finish until Heidi's note is in, with Cancel; Heidi's page is covered too, with Stop. Nothing is covered while recording.
- If the note page has been left, the note opens in a new tab and Heidi's note goes in there. If Heidi isn't signed in, the window says so; signing in there carries on.
- Heidi refusing the file, or its page changing, is said on the note ("Not sent to Heidi" with why) with Send to Heidi to try again. A recording stopped by closing its window isn't sent by itself: Send to Heidi on the note. A published note isn't changed: the note says to revert it to draft, then Add Heidi's Note.
- Patients > Recordings: a Heidi column.
- Loader and Starter: also run on scribe.heidihealth.com, for scripts whose @match names it. The loader updates itself on the PCs. The Starter (not yet in use: it has no update address, for when the repository goes private) gets the new site only when installed afresh.
- Health check: the editor check covers the parts of Halaxy's editor the recorder uses.

## Appointment recorder 0.2.1, 25 Nov 2026 (beta)
- The "Still recording" warning comes after 75 minutes instead of an hour (CH, 25 Nov 2026: some appointments are an hour long). The two-hour stop is unchanged.

## Appointment recorder 0.2.0, 25 Nov 2026 (beta)
- One file per session (CH, 25 Nov 2026: Heidi takes one audio file per session). Changing the microphone carries on in the same file: the microphone feeds the recorder through the AudioContext, and a new microphone is switched in underneath. No more 60-minute parts. Parts now only come from a window closed mid-recording and Continue Recording (or an AudioContext that isn't running); Download joins them into one Ogg file (each part decoded and encoded again, 16 kHz mono, with opus-recorder 8.0.5's encoder from jsDelivr).
- 16 kbit/s (about 7 MB an hour). A session left running (CH asked): "Still recording after an hour" on the note and in the window, and finished by itself after two hours (about 14 MB, under the 15.7 MB Halaxy is known to take).
- The note's patient, practitioner and date are read from the note when Start is pressed (GET /note/:id: patient.name, notePractitionerName, date). Patients > Recordings shows the patient and the practitioner by full name (CH: the practitioner of the note, not who pressed Start), and the note's date as its link. The recorder window names them too.
- Copies in Halaxy are titled "Recording 25-Nov-2026 10:00, <patient>, <practitioner>, note <id>" (CH, 25 Nov 2026); the 2-day clean-up reads both the new and the 0.1.0 titles. Downloads, which go to Heidi, are named by date and time only.

## Appointment recorder 0.1.0, Health check 1.1.65, 25 Nov 2026 (beta)
- New script, Patients group (CH, 25 Nov 2026; plan in the project doc heidi-recorder.md). Start Appointment on a clinical note opens a small recorder window (a blank page the note writes, so Halaxy's own code, including its inactivity log-out, doesn't run there) and records the session as Opus in Ogg, mono, about 24 kbit/s (Heidi refuses webm). Saved on this PC (IndexedDB) every 5 seconds; a new part at a change of microphone and every 60 minutes.
- On the note: the time, a microphone list (Monitor devices left out; each PC remembers its choice), a sound level as bars from a centre line, one per band of pitch, "No sound" after 30 seconds of silence, and Finish Appointment. Another note's page says a recording is under way. Start on the same note within 12 hours continues the same recording.
- Finished parts go to the "UPC scripts (recordings)" organisation (78972), titled "Recording yyyy-mm-dd hh:mm <initials>" (" part n"), with an "Appointment recorder" comment, one tab at a time; those copies are deleted after 2 days (CH agreed), only the recorder's own files. Recordings leave the PC after 14 days. A window closed mid-recording is marked stopped where its last chunk was saved.
- Patients > Recordings: this PC's recordings with their copy in Halaxy; Download and Delete.
- Health check: knows the new script's name.

## Portal fill 0.1.25, 25 Nov 2026 (beta)
- Bupa, Provider Details: chooses Urmston Physio Clinic as the lead provider when Bupa has another one chosen (CH, 25 Nov 2026: it stopped instead, with a hospital chosen). Stops only if the clinic isn't in Bupa's list. The other providers are left as they are.

## Ready to bill 0.4.16, 25 Nov 2026 (beta)
- New card "Billed, Not Submitted": the insurer's own invoices still Active (not marked Issued), with the patient, fees and invoice date, from the same Unpaid Invoices report, no extra requests (CH, 25 Nov 2026: a Bupa invoice made but not yet submitted to Bupa had dropped off the page). They count on the menu with the patients due ("7 to bill, 1 to submit").
- Card headings in Title Case: "Due to Bill", "Not Due Yet".

## Patient forms 0.1.9, Open-ended recalls 0.4.10, core 0.1.86, Health check 1.1.64, 25 Nov 2026 (beta)
- Riding out a Halaxy update (CH, 25 Nov 2026: Halaxy 127.26 went live at 07:27; for about half an hour the template page came back without its form, so 8 of tomorrow's reminders failed with "its edit page has changed", then 4 of them worked on their next try). Templates are read by core (UPC.templates): one retry, then the last good copy kept on the PC for up to a day. A reply that isn't the template page at all counts as temporary; the page without its content box counts as a real change.
- Patient forms: a temporary failure is tried again after 15 minutes (was an hour) and reported only if it lasts 2 hours. When a later try works, its earlier error is taken back from the health check. A reminder not yet sent shows "Not sent yet" instead of a blank.
- Open-ended recalls: Send recall reads the template the same way; a temporary failure says "try again in a few minutes".
- Health check: scripts can take back their own errors (upc-loader-error-clear); the daily data check reads the template page with a template the PC has read before.

## Tests, 24 Nov 2026 (fake clock, part 2)
- The next three slowest test folders wait on the fake clock too: Health check 67 to about 27 seconds, Patient forms 62 to 5, the loader 53 to about 35. Groups rebalanced: about 2.7 minutes of tests each, so a pull request's checks take about 3 minutes instead of 4.
- Health check: its two 20-second cases each run in a fresh browser context with the same storage, as Playwright replays a context's clock moves on every page loaded after them (a later page would look 20 seconds old at once).
- Loader: the "real repository" step waits until every script has run rather than a fixed 2.5 seconds a visit.

## Core 0.1.85, Remittances 0.4.9, 24 Nov 2026 (beta)
- Pills have an amber kind, warn (Halaxy's badge-warning), for something part done or needing a person (CH, 24 Nov 2026).
- Remittances: Finish and By hand are amber again (blue and grey since 0.4.8).

## To do 0.2.16, Arrived button 0.1.1, 24 Nov 2026 (beta)
- To do's Week view: the appointment counts show as soon as the week does (CH, 24 Nov 2026: they came and went while the page loaded). Each week's counts are kept on the PC and read again when over 15 minutes old or on Check Now; the read is the signed-in practitioner's five days only, not every practitioner's calendar over months.
- Arrived button: after pressing Arrived in the sidebar, its Status reads Arrived and the appointment is refreshed on the calendar straight away (CH, 24 Nov 2026: it still said Booked).

## Ready to bill 0.4.15, Old balances 0.2.5, Bank statement 0.2.11, Invoice Funder 0.8.7, Remittances 0.4.8, 24 Nov 2026 (beta)
- A row's result is a pill, as in To do, instead of coloured text (CH, 24 Nov 2026): "Queued", "Set to £ 0.00", "Written off", "Already in Halaxy", "Deposit applied", "Deposit added", "Task added", and "Not changed" in red with the reason under it.
- Old balances: a write-off that failed shows "Not changed" beside Write Off (it showed only the button).
- Remittances: each invoice's result (Paid in full, Excess, Finish, By hand, Check, Done, Failed) uses Halaxy's pills in place of the page's own coloured tags.

## Tests, 24 Nov 2026 (Portal fill steadier)
- Portal fill's test moves the fake clock on more gently (100 ms a turn, tests/fakeclock.py STEP): at full speed the time spent opening tabs used up the fill's own 60 seconds, so its claim was cleared before Halaxy sent CH's task (failed on GitHub after #190). About 50 seconds instead of 20, still under the 90-second limit.
- It waits for the membership tab's own answer ("Carrying on in the new tab") while the claim is still there, instead of reading it at one moment.

## Portal fill 0.1.24, 24 Nov 2026 (beta)
- Fill on the portal reads the funder invoice from Halaxy afresh, not from the page on screen (CH, 24 Nov 2026: fees merged onto one patient invoice after the page was opened left it linking to patient invoices that no longer existed, which was reported as a layout change, with a task and a health check problem). The fees, amounts and patient invoice are always the current ones.
- A patient invoice that no longer exists says "Refresh the page and try again." without a task or a health check problem.

## Tests, 24 Nov 2026 (pull requests only)
- The tests run on each pull request only, not again on main after the merge (CH, 24 Nov 2026: the same code was already tested; halves the Actions minutes once the repository is private). They can still be run by hand from GitHub's Actions tab.

## Tests, 24 Nov 2026 (fake clock)
- The five slow tests wait on a fake clock instead of real time (tests/fakeclock.py: until, run, idle move Playwright's clock on while waiting for core's pacing, retries and queues): Portal fill 216 to about 22 seconds, Bank statement 206 to 15, Remittances 146 to 18, Invoice Funder 132 to 11, Open-ended recalls 87 to 5. None is listed in tests/budgets.txt any more, so all are held to 90 seconds.
- Remittances' pacing check reads when each request left in the page's own time, not when it reached the test (it could read 0.24 seconds on a busy machine).
- Four test groups of about three minutes instead of six: fewer machines to set up, fewer Actions minutes once the repository is private.

## To do 0.2.15, 24 Nov 2026 (beta)
- With To do on, tasks leave Halaxy's bell: its list shows the other notifications only and its count goes down to match (CH, 24 Nov 2026). Halaxy's task notifications stay switched on for Halaxy without the scripts. The bell's list is read once each time Halaxy's count changes; if Halaxy's bell changes, the health check says so and tasks show in it again.

## To do 0.2.14, core 0.1.84, 24 Nov 2026 (beta)
- Week view headings are two lines in every column: the day, then the date and how many tasks ("Wednesday" / "25-Nov, 0 tasks"); the first column "Overdue or No Date" / "297 tasks" (CH, 24 Nov 2026: some ran onto two lines, some didn't).
- Tabs keep Halaxy's look on every page: the page's own link styles no longer underline them or turn them purple (CH, 24 Nov 2026: Script settings).

## Tests, 24 Nov 2026
- Six test groups of about four minutes each instead of five of up to eight, balanced by how long each folder takes (CH, 24 Nov 2026).
- Time limits on GitHub: 90 seconds a test folder (longer only for the folders in tests/budgets.txt, each with why) and 300 seconds a group; over the limit fails the check, and each group lists its slowest folders in the job summary. Slow tests are caught as they creep in.

## Title Case across the scripts, core 0.1.83, To do 0.2.13, 24 Nov 2026 (beta)
- Menu items, page titles, card headings, dividers, pop-up titles, tabs, column headers and buttons have a capital on every word, as Halaxy writes them ("Cards on File", "Ready to Bill", "Check Now"; CH, 24 Nov 2026). Sentences, messages and settings labels are unchanged. Core UPC.ui.titleCase, used by the page kit, dialogs and menu items; tests/check_scripts.py checks literal buttons and headers in beta.

## To do 0.2.12, core 0.1.82, 24 Nov 2026 (beta)
- Counts (menu and To do in the top bar) were squashed: the bell's count adds its padding to its height (content-box), ours took it from the height (CH, 24 Nov 2026, capture the same day). To do's count is placed from where Halaxy draws the bell's on its icon, measured on screen (Halaxy places it from the box around the bell, not the bell link).
- To do's Week view: each day's appointment count is a card of its own at the top of the day, without the purple edge, and only for clinicians (the signed-in person is one of Halaxy's practitioners), not administrators (CH, 24 Nov 2026).
- Our tabs (To do's List / Week, Script settings) look like Halaxy's: dark text, the selected one bold purple with a bar under it, no underlined links (CH, 24 Nov 2026).

## To do 0.2.11, 24 Nov 2026 (beta)
- A moved task stays in the list it was in, at its old place, with "Moved to ..." and Undo, until Check now or To do is opened again (CH, 24 Nov 2026: it vanished to its new list). Done stays beside Undo. Results stay after Halaxy's own pop-ups (Edit task).

## To do 0.2.10, core 0.1.81, 24 Nov 2026 (beta)
- A row's result is a pill, "Moved to 30-Nov-2026" or "Completed", with its own Undo beside it (CH, 24 Nov 2026: "Moved" in green text looked out of place, and should say where).
- The Undo toast stays until the whole batch is done, then for 15 seconds (CH, 24 Nov 2026: it went before the last move was written).
- Core: UPC.ui.page.pill; a toast with ms 0 stays until closed, and closeIn(ms).

## core 0.1.80, To do 0.2.9, 24 Nov 2026 (beta)
- Menu counts look like Halaxy's own count on the bell (CH, 24 Nov 2026): size, font and colours read from the bell's count and kept on the PC; they stay after the item's name. Core UPC.ui.countLook.
- The look was read from the first count in the top bar, which is the hidden Inbox's (grey, placed differently); now only from the bell (CH, 24 Nov 2026: To do's count was grey and covered the top of the icon). To do's top-bar link takes the bell link's size, so its count sits in the same place.

## To do 0.2.8, 24 Nov 2026 (beta)
- Linked to shows the record by name and opens it in a new tab: the invoice number, the patient's name, the appointment, the organisation, the clinical note (CH, 24 Nov 2026). Read from each linked task's Edit pop-up once, only for tasks on screen, at Halaxy's pace, and kept on the PC; tasks in the bell's list are taken from there.

## To do 0.2.7, 24 Nov 2026 (beta)
- The count on To do in the top bar looks like the bell's (CH, 24 Nov 2026: ours covered the icon): its size, place and colours are copied from Halaxy's own count on the bell, with a small badge close to it until the bell has shown one.

## Review requests 0.5.19, Open-ended recalls 0.4.8, Patient statuses 0.2.14, To do 0.2.6, core 0.1.79, 24 Nov 2026 (beta)
- Review requests: a Practitioner column (who the patient last saw). Below a "Done" line, Asked (the latest Review Request follow-up, sent or scheduled, with its date) and Not asked ("Don't ask this time", with Undo); a patient acted on moves down at once (CH, 24 Nov 2026).
- Open-ended recalls: the same "Done" line above Recalled and Not recalled, which always show.
- "Last note" (Review requests), the note read (Open-ended recalls, Patient statuses): the last visit's, not a later cancelled appointment's empty note dated ahead (CH, 24 Nov 2026).
- Note wording leaves out the past medical history and points about earlier problems ("Previous scoliosis as child - treated with physio, discharged" read as discharged; CH, 24 Nov 2026). Every note is read again once (core wording.current, WORDING_V 2).
- To do in Halaxy's top bar, in place of the Inbox (which the clinic doesn't use), with the same count; Halaxy's own clipboard or checklist icon if its icon font has one, else a drawing in the same grey.
- Core: UPC.ui.page.divider.

## To do 0.2.5, 24 Nov 2026 (beta)
- List or Week, and the week shown, are remembered for each person on the PC, so a save in one of Halaxy's pop-ups (which reloads the page) no longer goes back to List (CH, 24 Nov 2026).
- After that reload the tasks are read afresh, and asked for without the browser's copy, so a new task shows straight away without Check now.
- The week view's purple edge now matches the card headers (Branding's inset 4px #994DE6); it used Bootstrap's own purple by mistake.

## Task stamps 0.2.2, 24 Nov 2026 (beta)
- Enter now always gives a new "- " (CH, 24 Nov 2026: a recurring bug). Keys, focus and clicks are caught once for the whole page, before Halaxy's own handlers, instead of on each box: when Halaxy drew a pop-up again from a copy of its HTML, the copy carried our "done" mark but none of our handlers, and a handler of Halaxy's on the box could stop the key reaching ours.

## To do 0.2.4, 24 Nov 2026 (beta)
- Week view (CH, 24 Nov 2026): tasks have a purple left edge, and each day shows how many appointments the signed-in practitioner has (not counting cancelled, did not attend, rejected, declined, rescheduled or waiting list), from the shared calendar read.

## Record retention 0.1.3, 23 Nov 2026 (beta)
- After a batch, the Deleted patients are read from the Introduction Source report (CH, 23 Nov 2026: the only list that shows them). The patient list leaves Deleted patients out, even when asked for them, so every patient sent showed "Not changed" although Halaxy had changed them (live, 23 Nov 2026). Core UPC.patient.deletedIds.
- Statuses shown with a capital letter, as Halaxy shows them.
- Stored cards renamed Cards on file (CH, 23 Nov 2026); core 0.1.77 and Health check names to match.
- Health check 1.1.62: a request that never reached Halaxy ("NetworkError when attempting to fetch resource.", seen semi-regularly when a page is left mid-check) is no longer reported as Halaxy having changed; the check just runs again next time.

## Record retention 0.1.2, core 0.1.76, 23 Nov 2026 (beta)
- Record retention sends patients to Halaxy in batches of 50 through the Case Load report's Update patient status (CH, 23 Nov 2026: 875 due, which one at a time would be about 2,600 requests), then reads the Deleted patients back and shows each as Deleted or Not changed. "Set all N to Deleted" on Due. A patient not in the Case Load report is changed on their own Edit page.
- Stored cards: the cards on a Funding tab are found by their Remove credit card link's address (Halaxy gives every such link the same id, not a class, so none were found and nothing was removed; live, 23 Nov 2026).
- Core: UPC.patient.caseLoad (Case Load report, type 13: patient to practitioner pairings) and setStatusMany (/patient/bulk-update-status/LinkPaG); UPC.patient.listAll takes a filter.

## Stored cards 0.1.0 (new), Arrived button 0.1.0 (new), Record retention 0.1.1, core 0.1.75, Health check 1.1.60, 23 Nov 2026 (beta)
- New: Patients > Stored cards (CH). Cards on file that are no longer needed: nothing booked, no unpaid invoice of the patient's own, no unpaid insurer invoice in their name, last appointment at least 28 days ago (Clinic settings). Tick and "Remove N": asked once, then each card removed through Halaxy's Delete credit card pop-up, one at a time, and checked. Read from Halaxy's Credit Card Expiry report, the patient list and the Unpaid Invoices report.
- New: Arrived button. "Arrived" at the top of an appointment's right-click menu (it uses Halaxy's own Update status > Arrived), and an "Arrived" button in its sidebar, for appointments today that are Booked or Confirmed.
- Record retention 0.1.1: an error from the patient list is reported properly (it failed with "U is not a constructor").
- Core: UPC.reports.storedCards, UPC.patient.listAll, cards and deleteCard; Clinic settings for Stored cards and Record retention; menu order.

## Record retention 0.1.0 (new), Health check 1.1.59, 23 Nov 2026 (beta)
- New: Patients > Record retention (CH). Patients past the time their records are kept: 8 years after the last appointment, children until their 25th birthday (26th if 17 at the last appointment). Cards: Due, No date of birth, Deceased, No appointments; booked, Deleted and Contact records left out. Tick and "Set N to Deleted": asked once, then one at a time at Halaxy's pace. Nothing changes without that. Read from Halaxy's patient list when the page opens (kept for a day) and with Check now.

## Script settings 0.3.0, Task stamps 0.2.1, core 0.1.74, 23 Nov 2026 (beta)
- Script settings is a page (UI/UX audit step 3): Halaxy's title bar with the tab's buttons on the right, tabs This PC, Clinic settings and Options, a card for each group. Opened from the account menu over whatever page is showing; Close goes back to it. "Saved.", "Read again." and "Everything is up to date." are toasts.
- Clinic settings labels made plainer ("Ignore an excess over", "Dates to skip", "Portal fill: AXA payee").
- Task stamps: the comment in Halaxy's Cancel or Delete Appointment pop-up gets the stamp and "- " bullets too (CH, 23 Nov 2026: the clinic's own cancellations are recorded there, "RH off ill").

## Core 0.1.73, To do 0.2.3 and the queue pages, 23 Nov 2026 (beta)
- Undo and "batch finished" messages are toasts (in Halaxy's own alert area, which Toast alerts lifts out of the page), not bars across the page, so nothing moves (CH, 23 Nov 2026).
- The batch bar ("Updating tasks (3 of 12)") sits in the line under the title bar, in place of "Checked at", while the batch runs.
- Progress bars no longer jump: a page redrawing mid-step (Ready to bill does twice per patient) carried the bar straight to the step's end; it now carries on the slide from where it had got to, and a step's time is measured from the last real move (CH, 23 Nov 2026).

## Patient forms 0.1.7, 23 Nov 2026 (beta)
- A patient with no email address is no longer an error: the form and its reminder are noted as "No email address" and looked at again an hour later (Missing details lists them). Seen live: Halaxy refused a reminder with "The recipient must have a valid email address."

## Core 0.1.72, Ready to bill, 23 Nov 2026 (beta)
- Progress bars show real progress where the count is known ("Reading notes (12 of 40)": Missing details, Open-ended recalls, Review requests, Ready to bill, Bank statement, Remittances, Invoice Funder) and fill smoothly between steps instead of jumping. Single-step waits keep the moving bar.
- Ready to bill counts the patients it reads.
- To do 0.2.2: New task's search shows its results in a dropdown under the box (arrow keys and Enter, or click), like Halaxy's top search; "For" lists Halaxy's active users only. Our pages are full width again, like Halaxy's.
- Queued actions: with two or more queued, one bar under the title bar ("Writing off (3 of 12)") and, when the batch is over, one line saying how it went ("12 written off.", or "11 written off. 1 not changed."). Old balances, Ready to bill, Review requests, Open-ended recalls and To do (core UPC.ui.batch).

## To do 0.2.0, core 0.1.71, 23 Nov 2026 (beta)
- To do rebuilt after CH's review: a task opens in Halaxy's own Edit task pop-up (its date picker, several assignees, time, templates, Revert); New task finds the patient, invoice or organisation with Halaxy's search, then opens Halaxy's own add-task pop-up. Done takes effect at once with Undo (Halaxy's Revert); ticked rows done or moved to a date from Halaxy's date picker, with Undo. Filters (for whom, linked to what) remembered for each person. Week view: Monday to Friday, drag tasks onto a day, a tray of overdue and undated tasks. Our lists in a side column. The three buttons on each row are gone.
- Core: every page of ours one width (1200 px); lists show 25 rows, then "Show 25 more"; Halaxy's page underneath no longer scrolls up under the top bar while ours is shown; UPC.ui.halaxyPopup opens Halaxy's own pop-ups.
- Open-ended recalls: the send date in the Send recall pop-up uses Halaxy's date picker (core UPC.ui.datePicker).
- Task stamps 0.2.0: every task needs a due date, anywhere in Halaxy. The Task Due Date is marked required like Title, a new task starts on today, and Save is stopped ("Task Due Date is required.") while it's empty.
- CLAUDE.md: the pop-up and Undo exceptions, and the page layout.

## To do 0.1.0 (new), our pages on the page kit, core 0.1.70, 23 Nov 2026 (beta)
- New: Schedule > To do. Your Halaxy tasks by when they are due (Overdue, Today, This week, Later, No date), with Done, Tomorrow and Monday on each (confirmed, queued) and for ticked rows; New task linked to nothing, a patient, an invoice or an organisation, for anyone, with a stamped comment. Below, a card for each of our lists you can open, with its count and top rows. Menu badge: tasks overdue or due today.
- Ready to bill, Missing details, Open-ended recalls, Review requests, Patient forms, Insurer payments due, Bank statement and Remittances use the page kit: Halaxy's title bar with Check now on the right, full width, and search and sorting on their lists.
- Core: list pages publish their count and top rows for To do (UPC.todo); lists in cards are set up automatically.

## Appointment reminders 0.1.0 (new), core 0.1.69, health check 1.1.57, 23 Nov 2026 (beta)
- New: tidies Halaxy's own appointment reminder emails in the background (they carry the manage-booking link, so they are kept). When the booking confirmation went less than 24 hours before the reminder is due, the reminder is cancelled; an upcoming appointment with no email reminder gets one added at 06:00 two days before (none if that time has passed). Email only. Shared across PCs; "Appointment reminders: recent changes" lists what it did. Clinic settings: on or off for each, the 24 hours, and who it runs for (CH and WP).

## Branding 2.10.0, core 0.1.68, Old balances 0.2.0, and small fixes, 23 Nov 2026 (beta)
- Branding: a modern look for Halaxy's screens, trialled on live Halaxy first. Capitals off on buttons, tabs, card headings and pop-up titles ("ADD APPOINTMENT" reads "Add appointment"); rounded corners and a faint shadow on cards; amounts line up; plain tables highlight the row under the mouse in grey; links underlined on hover; a soft highlight on the current menu item; a purple focus ring. Its own switch: "Modern look" in Clinic settings (per person) or the Tampermonkey menu.
- Core: a page kit for our pages (Halaxy's title bar with the page's buttons on the right; search, sorting and "Show 50 more" on long lists; tick boxes for acting on several rows). Our menu items keep a fixed order. Amounts over a thousand are written with a comma (£ 1,234.00).
- Old balances: on the page kit. Tick invoices and "Write off 12" asks once, then writes them off one at a time.
- Missing details: "Booked in the next 14 days." when no past window is set (was "seen in the last 0."); no Last seen column under Not seen yet; "None." for an empty group.
- Ready to bill: "Status" for the "Why" column, without repeating the card ("Next booked 25-Nov-2026" under Not due yet); "None." for an empty group. "Status" also in Open-ended recalls and Review requests; "Reason" in Patient statuses' recent changes.

## Task stamps 0.1.6, 23 Nov 2026 (beta)
- The task page opened from the bell no longer shows the top Mark as completed, which led to a page where nothing could be done. The lower one (Task Completion pop-up) stays.

## Old balances 0.1.0, Review requests, Ready to bill, health check, 22 Nov 2026 (beta)
- New: Finances > Old balances (CH only for now). Active and Issued invoices with a balance, from Halaxy's Unpaid Invoices report: "Over 6 years" and "6 months to 6 years", each with a count and total. Write off (confirmed, queued) sets the invoice's status to Write-off.
- Queue, don't block: Review requests (Send review request, Don't ask this time) and Ready to bill (Set to £ 0.00) take the next press straight away; it waits its turn ("Queued") and they run one at a time. The browser asks before leaving while the queue is running.

## Core 0.1.67, Open-ended recalls 0.4.2, Patient statuses 0.2.12, Review requests 0.5.13, 22 Nov 2026 (beta)
- Note facts: what a clinical note's wording says is worked out once per note and reused by Open-ended recalls, Patient statuses and Review requests, on every PC, through a shared Admin Note "UPC shared list: Note wording" (kinds of phrase only, never the text; 150 days). Drafts are read again after a day.
- Patient statuses: two weeks after an open-ended recall went, with nothing booked since that visit, the patient is set to Discharged ("Recall sent 05-Dec-2026, nothing booked").

## Starter 1.0.0, loader 1.4.0, 20 Nov 2026
- New: loader/upc-starter.user.js, for when the repository goes private. Installed once per PC instead of the loader; it keeps the PC's access key (a read-only GitHub token, entered from its Tampermonkey menu), runs a saved copy of the loader at document-start and fetches new copies with the key. Menu: access key, status, fetch the loader again.
- Loader 1.4.0: sends the access key when there is one; the starter's problems (no key, key refused, key expiring within 30 days) appear in its problems and so in the health check. Installed on its own with no key it works as before.
- Names in comments, docs and tests replaced with initials (CH and so on). Script versions bumped for the comment changes only.

## Missing details 0.2.6, 20 Nov 2026 (beta)
- A first line of address that is only a place name ("Urmston", or the address's own town or county) counts as missing. One-word house names still count as an address. Patients checked before this are read again.

## Open-ended recalls 0.4.0, core 0.1.65, health check 1.1.54, 20 Nov 2026 (beta)
- Renamed from Open-ended patients: "Open-ended recalls" in the menu, page title, Clinic settings and health check (the file name stays).
- "Not recalled" card: patients marked Don't send, each with Undo (confirmed, queued) to put them back on the list.
- Send recall: the pop-up has a "Send on" date (the next weekday by default; earlier refused), always at 10:30.

## Open-ended patients 0.3.3, 18 Nov 2026 (beta)
- Send recall and Don't send queue: press the next patient straight away; each waits its turn ("Queued") and runs one at a time. The browser asks before leaving the page while the queue is running.
- Buttons line up with the text in their row.

## Open-ended patients 0.3.2, 18 Nov 2026 (beta)
- Weeks since the last visit instead of days.

## Note wording tuned on the clinic's notes: core 0.1.64, Open-ended patients 0.3.1, Patient statuses 0.2.9, Review requests 0.5.11, 18 Nov 2026 (beta)
- Six months of the clinic's notes (Heidi layout) read for how a course of treatment ends; the shared wording changed to match (project doc clinical-notes-structure.md).
- How treatment ends is read from the Assessment / Plan part only: past history ("discharged from orthopaedics", "nasal discharge", "self-management: gel") no longer counts.
- PRN / SOS count as open-ended only next to a follow-up, review or return, not medication ("paracetamol PRN").
- Added: "Return if symptoms recur / worsen / deteriorate / persist / not settling", "RTC PRN", "Follow-up if symptoms persist", "F/U available if needed"; "No further physio appointments required", "Final session today", "dc from physio". Anything put off "until" something doesn't count.
- Open-ended patients: a note that also discharges ("Discharge from physiotherapy ... return if symptoms recur") is finished, not open-ended. Notes are read again.
- Review requests: advice for later ("return if symptoms deteriorate") is no longer a sign against.
- Patient statuses: notes read again with the new wording.

## Open-ended patients 0.3.0, 18 Nov 2026 (beta)
- New card "Cancelled, not rebooked": last visit 3 weeks to 3 months ago, the booking after it cancelled or missed, nothing booked since. Same recall email. Left out when the last note says treatment finished, or they have an unpaid invoice of their own.
- "Don't send" on each patient: off the list for this visit, on every PC (counted as "not sending" under the list).
- Cards: Open-ended, Cancelled, not rebooked, Recalled. Column "Why": the wording found, or "Cancelled 22-Oct-2026" / "Missed ...".

## Open-ended patients 0.2.1, 18 Nov 2026 (beta)
- A list worked out by a PC still on an older version no longer replaces this PC's own (the Practitioner column was blank until every PC had updated).
- Line under the list shortened: "Last seen 21 to 91 days ago, nothing booked. Left out: ... not open-ended."

## Open-ended patients 0.2.0, core 0.1.63, 18 Nov 2026 (beta)
- Open-ended recalls: "Send recall" on each patient, after confirming, schedules the Halaxy template "Recall - Open-ended" through Email patient for the next weekday at 10:30, once per episode. The practitioner of the last visit is written in; Halaxy fills the patient's name (subject and body). Recorded in the shared note "Open-ended recalls", so every PC shows it under "Recalled" and it isn't offered again for that visit. Not sent if the template has a practitioner or appointment tag the script can't fill, or the patient has no email address.
- Practitioner column; the menu count is those still to recall.
- Core: a new Admin Note is found by its text, so two scripts adding notes at the same moment no longer stop each other.

## Health check 1.1.53, 18 Nov 2026 (beta)
- The notice no longer shows on the log-in page or before the signed-in name is read; it shows only to the people named (CH). Only a signed-in page whose name still can't be read after 20 seconds shows it, in case Halaxy has changed.

## Patient forms 0.1.4, 17 Nov 2026 (beta)
- Page laid out as the other lists: Check now and the progress bar (or "Checked at ...") under the heading, space between the cards.

## Patient forms 0.1.3, 17 Nov 2026 (beta)
- Sending and reminders back on (CH), after the held preview matched the live form history.
- "Don't send" no longer shows where a form has already gone.

## Patient forms 0.1.2, 17 Nov 2026 (beta)
- Reads the Send Patient form history as Halaxy lays it out (rows of divs, live 17 Nov 2026; 0.1.0 looked for a table, saw no forms and sent Progress Updates the campaign had already sent). If any sent form in the history can't be read, nothing is sent.
- A form or reminder Halaxy accepted is never sent again, even if it then can't be seen ("Check in Halaxy" on the page, and the health check is told).
- Still held. Check now on Patients > Patient forms shows what would be sent and reminded, reading only, in place of "Not sent yet" left by 0.1.0.

## Patient forms 0.1.1, 17 Nov 2026 (beta)
- Sending and reminders held: 0.1.0 couldn't read the Send Patient form history on live Halaxy and sent Progress Updates the 05:00 campaign had already sent (4 patients). The page still lists appointments.

## Patient forms 0.1.0, core 0.1.62, health check 1.1.52, 17 Nov 2026 (beta)
- New script. Bookings made after 05:00 the day before (which Halaxy's campaigns miss) get their form through Send Patient form, sent at once: Initial Assessment Form by insurer (Bupa, AXA Health, Aviva, else Standard) for IA fees; Progress Update for FU fees, or the Follow-up Form for the last funded appointment (invoice "10th of 10"). Sender is the treating practitioner; their first name and the appointment ("Wednesday 18-Nov-2026 10:00") are written in, as Halaxy fills these from the signed-in user. Not sent if the template has a practitioner or appointment tag the script can't fill. No fee yet (2a/2b): waits for one.
- Reminders at 18:00 the day before for any form not filled in (campaign or ours): the same template, "Reminder: " before the subject, the original link. Cancelled if the form is filled in first. None for a form sent less than 6 hours before.
- Patients > Patient forms: today's and tomorrow's appointments, the form and reminder for each, "Don't send", "Check now".
- Clinic settings: Patient forms (Who sees what, Send forms for: Late bookings only / All bookings / Nobody, Send at, Reminders, Reminder at).

## HTML source for emails 0.8, 17 Nov 2026 (beta)
- The <> HTML view on the online booking preferences page: the booking email (form[booking][bookingEmailText]) and the booking page's notes and terms.

## Schedule excess 0.2.0, core 0.1.61, 16 Nov 2026 (beta)
- The email is Halaxy's own "Chase - Excess Due" template (CH edits it in Halaxy), loaded for the invoice as the Send box does once the due date is set, and sent with its styling. No HTML kept in the script. Stops first if the template isn't there.
- Clinic settings: Schedule excess, Email template (default "Chase - Excess Due").

## Schedule excess 0.1.3, 16 Nov 2026 (beta)
- A cancelled scheduled payment no longer counts as scheduled: Halaxy keeps its link, reading "Scheduled payment cancelled" (live, 16 Nov 2026). Only "Scheduled (date time)" counts.

## Schedule excess 0.1.2, 16 Nov 2026 (beta)
- The payment is checked on the invoice afterwards ("Scheduled (23-Nov-2026 22:57)" in place of "Available"; the pop-up's own total stays at 0, so 0.1.1 reported a scheduled payment as not scheduled, live 16 Nov 2026). A payment already scheduled is found the same way.
- Scheduled exactly a week from when the button is pressed, to the minute (Halaxy fills a time an hour ahead).

## Schedule excess 0.1.1, 16 Nov 2026 (beta)
- Charge excess renamed Schedule excess (CH), and the button sits after Process Now and its drop-down. Halaxy's Process Now and Mark as Paid carry their address in data-modal-href, not href (live, 16 Nov 2026).
- Health check 1.1.51: checks #btn-email-invoice itself (it is the Send link) and Process Now, found either way.

## HTML source for emails 0.7, 16 Nov 2026 (beta)
- A template chosen from the list in a send box opens in HTML mode exactly as saved when it has styling the editor would strip (tables, styled paragraphs or cells), and is sent as written. Letter-style templates stay in the editor. Taken from Halaxy's own fetch of the template (/communication/template/render/...), so merge tags are kept for Halaxy to fill in.

## Charge excess 0.1.0, 16 Nov 2026 (beta, new)
- A "Charge excess" button next to Mark as Paid on a patient invoice billed to its funder with something outstanding. After a confirm: Due Date a week from today, the "Insurance excess due" email sent through Halaxy's Send Invoice Email (our HTML as the message, styles kept, [Payment Link] and [Patient First Name] filled by Halaxy), then a one-off payment of the outstanding amount scheduled from the card on file for the same date. Stops first with no card, a payment already scheduled or no email address.
- Health check 1.1.50: knows Charge excess and checks the Send button and Mark as Paid on invoice pages where it shows.

## Calendar controls 2.16, 16 Nov 2026 (beta)
- Just me / All practitioners no longer sit on top of Day / Week / Month on a narrower screen (CH's laptop, 16 Nov 2026): they switch to "Me" / "All" when that is enough, otherwise move to a line of their own under the toolbar, and go back when there is room. Measured on the page, so it follows the window width and zoom.

## Wording and look, 16 Nov 2026 (beta; 17 scripts)
- On-screen text no longer explains the clinic's processes or how a script works (CH, 16 Nov 2026): list intros and long footers, step-by-step paragraphs in confirm pop-ups, explanatory brackets in Clinic settings labels and row notes are removed or shortened. Task comments give the facts only.
- Look: errors, warnings and confirmations use Halaxy's own message boxes; no faded rows (each group has its own card); no version lines on pages (Script settings lists versions); "Check now" and "Checked at 12:30 on 16-Nov-2026." everywhere; the small progress bar instead of "Working...".
- Missing details: columns Next appointment and Last seen; the banner lists what is missing, email included.
- Forecourt lights: the settings pop-up shows only what isn't a clinic setting yet, plus the timer and the next two weeks.
- Rebate sync: its "stopped" task goes to the person named in Clinic settings (new: Who gets tasks, Rebate sync stopped), Carl Healy by default.
- tests/check_scripts.py checks beta for red-text paragraphs, faded rows, version lines, "Check again" and em dashes.

## Missing details 0.2.4, 16 Nov 2026 (beta)
- Two groups (CH, 16 Nov 2026): ongoing patients (an appointment attended in the last 18 months: worth a call) and not seen yet (they fill in the online form before their first visit: no chasing). The menu count is ongoing patients only; the banner and the calendar mark stay for everyone with gaps. The calendar is read 18 months back for this (still one request).

## Portal fill 0.1.20, 16 Nov 2026 (beta); Missing details and Patient statuses to stable
- Portal fill: once the insurer's site says the invoice was submitted, the Halaxy tab it was started from marks the funder invoice Issued straight away (CH, 16 Nov 2026), and the portal offers "Back to Halaxy", which closes the portal tabs of that fill. The portal panel is in the clinic's brand colours.
- Stable: Missing details 0.2.3, Patient statuses 0.2.7 and core 0.1.59 (CH, 16 Nov 2026). Patient statuses needs core's fix for a patient number Halaxy fills in on save; Missing details' sharing between PCs needs it too. Each stable script's own tests from the last promotion pass on this core, except two that only object to its hourly clinic settings read (Forecourt lights, Review requests); Remittances 0.3.2's own test gives the same result on this core as on the previous stable core.
- Review requests 0.5.9: owing money is read from the Unpaid Invoices report (one request; its Payer ID is the clinic's patient number, P-005365, so matched by name); only a patient it names has their own invoices read to be sure.

## Review requests 0.5.8, core 0.1.59, health check 1.1.48, 16 Nov 2026 (beta)
- Review requests: the "No review request" label is no longer read (CH will remove it from patients). "Don't ask this time" replaces "Don't ask": it notes the patient and the visit it applies to in the shared Admin Note "UPC shared checks: Review requests" (nothing changes on the patient), so they are suggested again after a new visit; their notes aren't read meanwhile.
- Core: our own progress bars, ticks and radio buttons are in the clinic's brand purple.
- Health check: Review requests no longer relies on the patient Edit page.

## Shared lists, 16 Nov 2026 (beta)
- Core 0.1.58: `UPC.sharedResult(name)`: one PC works a list out and every PC shows it, from the Admin Note "UPC shared list: <name>" on UPC scripts (settings) (the result as JSON on its last line; Halaxy keeps at least 150,000 characters in a note, live 16 Nov 2026). Who works it out is claimed in "UPC shared checks: Lists".
- Insurer payments due 0.1.9, Open-ended patients 0.1.10, Review requests 0.5.7, Ready to bill 0.4.5: their lists and counts are shared. A PC reads the shared list at most every 10 minutes in the background, and when the page opens; it works the list out only when it is due and no other PC is doing so.

## Clinic settings: every value written, 16 Nov 2026 (beta)
- Core 0.1.57: saving Clinic settings writes every setting (not only those changed), so after one save no PC falls back to its own values. A setting not yet saved shows what this PC uses now, offered by its script (Forecourt lights schedule and who it reminds, AXA payee details, arrival chime, chat alarm, branding, Userpilot).
- Script settings 0.2.5: says how many settings are not yet saved for every PC, and marks values "from this PC".
- Alerts 1.0.3, Block reporting 0.2.2, Branding 2.9.5, Forecourt lights 0.3.2, Portal fill 0.1.19: offer their current per-PC values.

## Per-person settings, 15 Nov 2026 (beta)
- Core 0.1.56: per-person clinic settings ("Everyone", or people ticked) and choices: Forecourt lights reminders, arrival chime, chat alarm, clinic branding, branding font, Halaxy's tours (Userpilot). They follow whoever is signed in, on any PC; only CH changes them (Script settings > Clinic settings). Core keeps what applies to this PC's last sign-in for scripts that start before the page is ready.
- Alerts 1.0.2, Block reporting 0.2.1, Branding 2.9.4: use them once set; until then the PC's own switch (and the Tampermonkey menu switch is only offered until then).
- Forecourt lights 0.3.1: who is reminded is per person once set; "Remind me later" follows the person to other PCs; checks again as soon as the clinic settings are read.
- Script settings 0.2.4: Everyone or people ticks, and choice lists.

## Money checks shared between PCs, 15 Nov 2026 (beta)
- Core 0.1.55: the insurer profiles seen (for matching bank lines and for the ten-day deposit check) are shared by every PC (Admin Note "UPC shared checks: Insurer profiles"; written after a step the user confirmed, never while only reading); the ten-day deposit check runs once a day for the clinic (claimed in the note), over every PC's profiles. One save at a time per shared note on a page (two at once each wrote over the other's change).
- Remittances 0.4.3: remittances waiting for their money are shared (Admin Note "UPC shared checks: Remittances waiting"; done once paid), so the ten-day check covers every PC's and runs once a day for the clinic.
- Bank statement 0.2.6: reads the shared profiles before matching; notes the profiles seen after recording.

## Clinic settings stage 3, 15 Nov 2026 (beta)
- Core 0.1.54: new kinds of clinic setting (days of the week, dates, text, words, an order of names); saving one value keeps the others; `UPC.settings.isSet`; `UPC.shared(...).cached()`.
- Forecourt lights 0.3.0: clinic evenings, off time, minutes before sunset, reminder time and dates to skip are clinic settings (until set there, each PC keeps its own). Done marks and what the timer is set to are shared by every PC (Admin Note "UPC shared checks: Forecourt lights"), so Done on one PC clears the reminder on the others (a pop-up already showing closes within 5 minutes). A PC reads the note only while a reminder is due or showing; a Done the page left before saving is written on the next page. Whether reminders show on a PC, and for whom, stay per PC.
- Portal fill 0.1.18: AXA payee details are clinic settings (until set there, each PC keeps its own).
- Calendar controls 2.15: the column order for All practitioners (by name) and the professions left out are clinic settings (until set there, the order by Halaxy ID as before).
- Script settings 0.2.3: ticks for days, a box of dates, text boxes, and up and down buttons for the calendar order. Health check 1.1.47: wording for the new kinds.

## Core 0.1.53, health check 1.1.46, 15 Nov 2026 (beta)
- Admin Notes: Halaxy's notes list puts a "Log Notes" heading before each note's text and an empty div after it (capture 15 Nov 2026), so every note's first line read as "Log Notes" and the scripts never recognised their own notes (clinic settings fell back to the defaults and each save made a new note; each PC made its own shared-check note; the bank statement register entries weren't found). The heading and div are now left out when reading. Test mocks list notes the same way.

## Core 0.1.52, Script settings 0.2.2, 15 Nov 2026 (beta)
- Admin Notes: the notes list is asked afresh each time (no cached copy), and after a save it is looked at up to three times before saying the note isn't there (live, 15 Nov 2026: "Halaxy accepted the note but does not list it as written" although it was saved; likely also behind the duplicate shared-check notes).
- Clinic settings: the newest settings note is used; older copies are deleted on the next save. An empty value means the default for every kind of setting.
- Script settings: the Clinic settings table fits the pop-up (fixed column widths, long lists wrap).

## Clinic settings stage 2: people, 15 Nov 2026 (beta)
- Core 0.1.51: people settings. Who sees each page (Ready to bill, Missing details list, Insurer payments due, Open-ended patients, Review requests, Feedback alerts, Patient statuses, Bank statement; a page's list also decides on whose sign-in its background checks run), who gets each script's tasks (Feedback alerts, Remittances, Bank statement, Portal fill), and who Forecourt lights can remind. At least one person per page. Only CH can change clinic settings (not itself a setting).
- Script settings 0.2.1: ticks for people, a list for one person (offered: Halaxy's practitioner list, everyone named in a setting, who is signed in); a refused save keeps the changes on screen.
- Remittances uses the same "not matched after" days as Bank statement. Portal fill passes the task owner to the portal, which names them if a fill stops.
- Health check 1.1.45: wording for people settings it can't use.

## Clinic settings, 15 Nov 2026 (beta)
- Core 0.1.50: `UPC.settings`, the rules every PC shares, kept in the Admin Note "UPC clinic settings" on UPC scripts (settings) (one `key = value` line for each value that differs from the default). Read about hourly by each PC; a value outside its limits or a line that can't be read falls back to the default.
- Script settings 0.2.0: a Clinic settings section. Everyone sees the values; only CH can change them ("Save for every PC"). Values outside their limits are refused.
- Ready to bill, Insurer payments due, Open-ended patients, Patient statuses, Review requests, Missing details and Bank statement read their rules from it (excess limit, rolling and quiet periods, overdue days, look-back windows, discharge gap, send time, minimum age and so on). Page text gives periods in days.
- Health check 1.1.44: reads the clinic settings daily and lists any value it can't use.

## Core 0.1.49, health check 1.1.43, 15 Nov 2026 (beta)
- Shared checks: spare copies of a shared note are deleted (CH, 15 Nov 2026), through Halaxy's own Delete Admin Note pop-up, checked by listing afterwards. Only the scripts' own copies are touched; one Halaxy won't delete is relabelled "Spare copy ..." and tried again on a later save. Core `UPC.adminNotes.remove`.
- Health check: opens (never confirms) the Delete Admin Note pop-up on UPC scripts (settings) to check its Delete link is there.

## Core 0.1.48, health check 1.1.42, 15 Nov 2026 (beta)
- Shared checks: when several PCs make the same note at once (live, 15 Nov 2026: three for Missing details), every PC uses the oldest, takes in the others' lines (newest check wins) and relabels the others "Spare copy of ... It can be deleted." The health check's wording follows.

## Missing details 0.2.1, core 0.1.47, 15 Nov 2026 (beta)
- What a PC already knew before the shared note existed (or knows more recently than the note) is added to the note with the time it was found, so earlier checks are shared straight away rather than as each patient comes due. A newer line in the note always wins.

## Shared checks between PCs, 15 Nov 2026 (beta)
- Core 0.1.46: `UPC.shared(name)`, one Admin Note per script on UPC scripts (settings) (organisation 78842) holding what each PC found (id | when | codes, never names) and claims, so two PCs don't check the same thing. Lines that can't be read are dropped on the next save and the health check is told; a note that lost its heading is found by its id and rewritten; a deleted note is made again.
- Missing details 0.2.0: reads the note before checking, claims the patients it is about to check (40 at a time) and notes what it found, so the clinic reads each patient once instead of once per PC. A patient read on their own page is noted when the outcome differs (details just saved, new gaps). Every PC reads the note every 30 minutes for banners and calendar marks. If the note can't be read, each PC checks for itself as before.
- Health check 1.1.41: reads the shared notes daily; two notes for one script are mentioned (the newer is used).

## Missing details 0.1.2, 15 Nov 2026 (beta)
- The banner also shows on a patient's Invoices and Appointments tabs (addressed /patient/invoice/:id/ and /patient/appointment/:id/).

## Missing details 0.1.1, 15 Nov 2026 (beta)
- Space below the banner, so it no longer touches the notes.
- Fewer reads: a patient with gaps is read again only on the next page after a visit to their Edit page (when the details may have been saved), or after 10 minutes; moving between their pages otherwise costs nothing.

## Missing details, 15 Nov 2026 (beta)
- New, Missing details 0.1.0 (CH, 15 Nov 2026): patients missing a first or last name, date of birth, address (first line and postcode) or phone number.
  - A banner on every page of that patient for everyone, until the details are saved; it mentions email as well when there is none ("if they use one"), but email alone never brings it up.
  - Patients > Missing details for CH and WP: everyone booked in the next 14 days or seen in the last 30 with gaps, soonest appointment first, with the practitioner and a link to the Edit page; a count on the menu; a separate greyed list of those with only no email.
  - Read from each patient's Edit page (nothing saved): complete patients again after 30 days, those with gaps after a day, at most 40 a run every 3 hours in the background.
- Calendar controls 2.14: a warning sign before the name on the appointments of patients missing details (from Missing details' check on that PC; no extra requests).
- Health check 1.1.40: the Edit page's date of birth, phone and email fields.

## Statement register as Admin Notes, 14 Nov 2026 (beta)
- Bank statement 0.2.3 (CH, 14 Nov 2026): each statement's register entry is now an Admin Note on the Starling Bank profile, not a PDF file. Same details (period, fingerprint, balances, who read it and when, each insurer payment and what became of it); one request reads every entry, and saving one is the Admin Note pop-up only.
- Core 0.1.45: `UPC.adminNotes` (list, add, update) for organisations and patients.
- Health check 1.1.39: the Admin Notes list and Add pop-up on the Starling Bank profile.

## Ready to bill: excess limit, 14 Nov 2026 (beta)
- Ready to bill 0.4.2 (CH, 14 Nov 2026): an excess on the intake form over £ 500 (was £ 2,000) is taken as a mistake (an extra 0, the annual limit) and the 2-fee rule is used instead. Real excesses run to about £ 300.

## Contacts made patients, 14 Nov 2026 (beta)
- Core 0.1.44: when a Contact's status is changed, Halaxy gives them a patient number. Setting a status no longer reports that as "these details now read differently" (a number that was blank before may fill in). Anything else that changes is still reported.
- Patient statuses 0.2.5: a change that went through but needs a look is logged as "Changed, but please check", not "Not changed".

## Ready to bill: Discharged patients, 14 Nov 2026 (beta)
- Ready to bill 0.4.1 (CH, 14 Nov 2026): a patient whose status is Discharged and who has nothing booked is due straight away ("Discharged, nothing booked"), for any funder, without waiting for 14 quiet days, and is not held for the excess. The status comes with the calendar events already read, so no extra requests.

## Ready to bill: rolling instead of month end, 14 Nov 2026 (beta)
- Ready to bill 0.4.0 (CH, 14 Nov 2026): the month-end rule is gone. Bupa, AXA, WPA and Aviva patients are due once their oldest unbilled fee is 4 weeks old, unless their next visit is within 7 days (then after it, on the same bill), so billing is spread through the month and nobody drops off the list on a set day. The excess hold now also ends when no more fees are coming (no visit for 14 days, nothing booked). Authorisation used up, 14 days quiet and 3-month-old fees still make a patient due.

## Bank statement: last month's statement due, 13 Nov 2026 (beta)
- Bank statement 0.2.2 (CH, 13 Nov 2026): from the 15th, a blob on the menu item while last month's statement isn't in the register (before the 15th, the month before). Checked at most once a day from the Starling Bank profile, in the visible tab, and again straight after a register is saved.

## Promoted to stable, 13 Nov 2026
Confirmed by CH on live Halaxy: core library 0.1.43 (pacing, report retry), health check 1.1.38, Alerts 1.0.1, Branding 2.9.3, Calendar controls 2.13, Forecourt lights 0.2.2, Outstanding actions 0.5.5, Task stamps 0.1.4, Toast alerts 1.2, Script settings 0.1.1 (grouping and new names), Email HTML 0.5 (was HTML source for emails), Text boxes 1.2 (was Auto-expanding text boxes), Ready to bill 0.3.4, Rebate sync 0.3.3, Review requests 0.5.4, Invoice Funder 0.8.3 (replaces Bill funder), Feedback alerts 0.1.5 (replaces Survey feedback), Insurer payments due 0.1.6 and Open-ended patients 0.1.7 (new on stable). Custom Reports retired from stable. Held on beta: Bank statement, Remittances 0.4 (stable keeps 0.3.2, checked against the new core), Portal fill, Patient statuses, Mobile layout, Block reporting.

## Bank statement: Save to register, 13 Nov 2026 (beta)
- Bank statement 0.2.1 (CH, 13 Nov 2026): a statement not in the register yet, or whose entry is out of date, shows "Save to register" (or "Update register"). After confirming, it writes the register entry on the Starling Bank profile without recording any money, so reading old statements again fills the register in even when there is nothing to record.

## Report hiccups, spacing, 13 Nov 2026 (beta)
- Core 0.1.43: a report page that comes back without its table (a passing Halaxy hiccup, seen on two PCs at 13:29 on 13 Nov 2026) is asked for once more 20 seconds later; only if it fails again is the report said to have changed, naming the page Halaxy sent instead. Space between "View log" (or its open log) and the card below it.
- Remittances 0.4.1: the page's description says where the money now comes from (the bank statement's deposit) and that a copy goes on the insurer's profile.

## Insurer money through funder deposits, 13 Nov 2026 (beta)
- CH, 13 Nov 2026: insurer payments now go onto the insurer's profile as a deposit, made only from the bank statement, then applied to invoices. Whichever of the bank statement and the remittance comes second applies it, only when the amounts agree exactly, and only after you confirm.
- Bank statement 0.2.0:
  - Each insurer payment becomes a Direct Deposit on the insurer's profile, dated the bank date, with a note naming the bank line and statement. If a remittance put through Remittances names its invoices and they agree, it is applied to them and the remittance copies say so. Otherwise it waits for the remittance.
  - Never twice: payments already recorded the old way show "Already in Halaxy" and get no deposit. A deposit already on the profile is found by its note. A deposit of the same amount with no note shows "check".
  - Lines dated before 1 November 2026 are never in "Record all": reading an old statement again only fills in its register and shows anything not found, to check.
  - The statement register: one small PDF per statement on the Starling Bank profile (period, balances, line count, fingerprint, who read it and when, and each insurer payment with what became of it). A statement read again, or one overlapping it, is recognised.
  - Tasks for CH on the insurer's profile, or a general task when the profile isn't known.
- Remittances 0.4.0:
  - New remittance name: "Bupa remittance 2026-10-28 ref 2455419 £ 216.00".
  - The remittance is filed once on the insurer's profile, with the whole remittance in its comment. The same file is updated, not duplicated; a different file under that name gets a task.
  - Once excesses are moved, it applies the insurer's deposit from the bank, after asking, when there is exactly one deposit of the remittance total, dated from 3 days before to 30 days after the remittance, and each invoice shows what the remittance paid. Anything that doesn't agree gets a task on the profile.
- Ten days on: deposits with no remittance, and remittances with no money in the bank, get a task on the insurer's profile (checked once a day per PC when either page opens).
- Core 0.1.42: `UPC.deposits` (list, details, add, apply, insurer profiles seen, lingering check), `UPC.orgFiles` (list, find, details, update, attach on a funder profile), tasks on a profile and general tasks, the invoice's Bill To profile, and adding to an attachment's comment (`append`).

## Bank statement page laid out like Remittances, 13 Nov 2026 (beta)
- Bank statement 0.1.9 (CH, 13 Nov 2026): the same layout as Remittances: a "Read a bank statement" card saying what it does, the same drop box (highlighted while a file is dragged over), then progress and notes, then the results.

## Progress bar instead of step-by-step output, 13 Nov 2026 (beta)
- CH, 13 Nov 2026: no live list of steps while a script works. Core 0.1.41 adds one shared display (`UPC.ui.run`): a progress bar with one line saying what it is doing now; once finished, the full results in one go, any problems listed, and the steps behind a "View log" button.
- Remittances 0.3.15: reading and checking a remittance, applying excess fixes and attaching, and finishing part-way moves all show the progress bar; the table appears when it has finished.
- Invoice Funder 0.8.3, Rebate sync 0.3.3 and Bank statement 0.1.8 (reading, matching and recording): the same.
- Ready to bill 0.3.4, Review requests 0.5.4, Open-ended patients 0.1.7, Insurer payments due 0.1.6 and Feedback alerts 0.1.5: a small moving bar beside the status line while they check.

## Remittances: add a missing line by hand, 13 Nov 2026 (beta)
- Remittances 0.3.14 (CH, 13 Nov 2026): "A line missing? Add it from the paper copy" on scanned remittances, and on any whose amounts don't add up to its total: invoice number, amount paid, amount billed if shown, and a tick for member contribution or excess. The line is checked in Halaxy like any other and the totals are checked again; it then takes part in moving excesses and attaching as normal.

## Remittances: scanned AXA misreads, 13 Nov 2026 (beta)
- Remittances 0.3.13: an invoice number the text recognition reads as "UPGC-..." (or with G or O for the C) is still found (live 13 Nov 2026: an AXA remittance showed one of its two invoices), and an explanation joined onto the same row as the invoice number still counts ("member contribution" = excess).

## Remittances: full details on older copies, and Check remittance, 13 Nov 2026 (beta)
- Remittances 0.3.12 (CH, 13 Nov 2026):
  - Where the remittance is already attached without the full details (attached by hand, or by an older version), it compares the attached file with the one loaded. The same file: its title and comment are updated in place (Halaxy's attachment edit pop-up), no second copy. A different file under the same name (the wrong document, say): left alone, this remittance attached as well with its details, and a task for CH to check the other one. Already with the full details: skipped as before.
  - "Check remittance" next to each remittance attached to an invoice (titled by Remittances, or a date name like "2026-10-28.pdf"): opens Remittances with that file loaded, to move an excess not moved yet or add the full details.
- Core 0.1.40: an invoice's attachments in parts (`attachmentList`: created, category, title, comments, download and edit links); `UPC.files.sameFile` and `UPC.files.updateAttachment`.

## Remittances: re-uploading says what's already done, 13 Nov 2026 (beta)
- Remittances 0.3.11 (CH, 13 Nov 2026: re-uploading old remittances): an invoice whose excess was already moved (by an earlier upload or by hand, however it was split over the fees) now shows "Excess moved" with how much, instead of "Insurer was billed ... but the Halaxy invoice is ...". Part moved, or more than the excess moved: says how much and leaves it for a check by hand. Nothing is moved twice. The comment's "billed" is now what the insurer was billed, not Halaxy's total after the move.

## Bank statement: certain about what's already recorded, 12 Nov 2026 (beta)
- Bank statement 0.1.7 (CH, 12 Nov 2026: "as robust as possible"):
  - A recorded payment's note decides whose it is. Bank statement notes the insurer, bank date and reference on each payment it records; a payment whose note names this bank line makes it certain, and one whose note names another bank line is never counted for this one (read from the invoice, only for payments that look like a match).
  - A payment recorded by hand (no such note) counts only if dated on the bank date or up to 5 days before it (the remittance's date), and only when nothing else could be it. If another payment on the statement from the same insurer for the same amount is close by, or the payment is dated before the statement starts (it may be last month's), neither is marked: each says to check which is recorded, and nothing is ticked.

## Bank statement knows what's already recorded, 12 Nov 2026 (beta)
- Bank statement 0.1.6: reads the payments already recorded in Halaxy (Halaxy's Income report, one request) and shows a bank line as "Already in Halaxy", with nothing to do, when the insurer's payments recorded around its date add up to it (Direct Deposit and the like, not card or online; from 10 days before the bank date to 3 after, the same day first), or our invoice numbers in its reference were paid that amount (CH, 12 Nov 2026: once a payment was recorded by hand, it had looked further back for something else to match). Works for payments recorded by hand, on another PC, or by Bank statement itself. A remittance whose comment lists its invoices gathers all of them, even ones outside the recent invoices it looks at.
- Core 0.1.39: `UPC.reports.paymentLines(start, stop)` reads Halaxy's Income report: each payment's invoice, payer, funder, date, method and amount.
- Remittances 0.3.10: the comment on each attached remittance also lists every invoice it covers ("...; invoices UPC-38023, UPC-37981").

## Put back as it was when something fails, 12 Nov 2026 (beta)
- Core 0.1.38: moving part of a fee between a funder invoice and a patient invoice is now all or nothing (CH, 12 Nov 2026: a job shouldn't be left half done). If Halaxy refuses any step after something was changed, the fee is put back exactly as it was (rebate, the line billed back to the same funder invoice on its own date, Issued again if it was) and the message says so. If putting it back fails too, it says exactly what to check.
- Remittances 0.3.9: when one fee of an invoice can't be moved, the fees already moved on that invoice are moved back too, so the invoice is as it was before Remittances started on it, and a task "Remittances stopped on UPC-...: please check" is added for CH on the funder invoice saying why.
- Rebate sync 0.3.2: when a change stops, it is put back (core) and a task "Rebate sync stopped on UPC-...: please check" is added for CH on the funder invoice.
- Bank statement 0.1.5: every invoice on a bank line is checked before any payment is recorded, so a surprise (an invoice now showing a different amount) stops it with nothing recorded. If Halaxy refuses a payment part way, it lists what was recorded and adds a task for CH; Record again carries on from there. Recorded payments aren't taken off by the script yet: that needs a capture of Halaxy's payment delete.

## Bank statement: paid in full, and safer matching, 12 Nov 2026 (beta)
- Fix (core 0.1.37): an invoice paid in full shows as a "Receipt" with no Outstanding row, so after recording a payment that cleared it, Bank statement said it couldn't check it and stopped before the next invoice on the same bank line (CH, 12 Nov 2026: UPC-38023 recorded, UPC-37981 not). A Receipt, or an invoice marked Paid in full, now counts as nothing outstanding. Pressing Record again carries on: the invoice already recorded is skipped.
- Bank statement 0.1.4: only invoices dated in the 120 days before a payment are matched to it, and an amount on its own (one invoice, or the only set that adds up) is offered to tick, never ticked. Once a payment's own invoices were paid, it had reached back to older unpaid invoices that happened to add up (CH, 12 Nov 2026). Ticked by itself only with evidence: our invoice number in the bank reference, or the invoices one remittance covers.

## Excess moves on Issued invoices, 12 Nov 2026 (beta)
- Fix (core 0.1.36): moving an excess on a funder invoice marked Issued stopped part way. The fee came off, but Halaxy only offers Active invoices when billing a funder, so it couldn't go back on (CH, 12 Nov 2026: UPC-38023 and UPC-37983 left with a fee waiting on the patient invoice). An Issued funder invoice is now set back to Active for the change and marked Issued again afterwards, even if something fails in between. Rebate sync and Remittances both use this. New `UPC.rebate.resume` bills a fee left waiting back to its funder invoice with its own date.
- Remittances 0.3.8: an invoice left part-way is recognised ("Finish": the fee waiting on the patient invoice, within the remittance's dates, missing from the funder invoice) and finished first with one confirmation, then checked again. Bupa rows already moved are counted as done, so the rest of the fix is offered as usual.

## Bank statement and remittances, after the first live run, 12 Nov 2026 (beta)
- Fix (core 0.1.35): a payment recorded by Bank statement showed "not accepted by Halaxy" although Halaxy had recorded it, and recording stopped there, so the other invoices on the same bank line were left unpaid (CH, 12 Nov 2026). Halaxy answers Mark as Paid with something other than OK, so the invoice itself is now the answer: it is read back, and only Halaxy returning the form counts as a refusal.
- Bank statement 0.1.3: never records an invoice twice (one already showing a payment with the same note is skipped); saves progress after each invoice, so a stop part way carries on from there next time ("£ 80.00 already recorded on ...; the rest: ..."). The date of a remittance attached by hand is read from its file name ("2026-09-30.pdf"), and from Remittances' comment ("payment date ..."); a remittance dated up to 5 days before the payment is preferred (CH: Bupa and AXA almost always pay 2 days after). When a remittance paid a bank line but Halaxy still shows more on its invoices (an excess not yet moved to the patient), it says to run the remittance through Remittances first.
- Remittances 0.3.6: the comment on each attachment also gives the payment date and what was billed and paid on that invoice ("Insurer reference 2662551; payment date 28-Oct-2026; remittance total £ 216.00 over 3 invoices; this invoice billed £ 170.00, paid £ 136.00"); Bupa's reference is its BACS reference, the bank reference. A remittance attached by hand, named by its date, isn't attached again.

## Reports read correctly; reporting to Halaxy blocked, 12 Nov 2026 (beta)
- Fix (core 0.1.34): an invoice with more than one fee was read from Halaxy's Unpaid Invoices report as its first fee only, with no balance (CH, 12 Nov 2026: UPC-37737, 2 fees for £ 80.00, shown as 1 fee for £ 40.00 with nothing still to pay). Halaxy leaves the invoice cell blank on an invoice's later fee rows and puts the balance on its last row; every fee row now belongs to its invoice and carries its balance. This also affected Insurer payments due (fees, amount, still to pay), Bank statement (such invoices couldn't be matched) and Ready to bill (later fees of an invoice not counted). The tests now use Halaxy's real layout.
- Block reporting to Halaxy 0.2.0 (was Block error reporting): Userpilot (Halaxy's product analytics, tours and announcements) is blocked too, in the same three ways, including its connection (CH, 12 Nov 2026). It can be let through again on a PC from Script settings ("Halaxy's tours and announcements").

## Quieter background checks and blocked error reporting, 12 Nov 2026 (beta)
- Core 0.1.33: `UPC.background`. Background checks (menu counts, Patient statuses, Feedback alerts, the health check's daily check) run only in the visible tab, between 7 am and 9 pm, while someone has used the PC in the last 30 minutes, and fall due at their interval give or take 15%, not on an exact clock (CH, 12 Nov 2026). Outstanding actions and Calendar controls stop their regular checks when nobody has used the PC for 30 minutes.
- Insurer payments due 0.1.5: menu count twice a day instead of every 2 hours.
- Patient statuses 0.2.4: at most 15 changes a run, 3 to 6 seconds apart.
- New: Block error reporting 0.1.0 (System; now Block reporting to Halaxy). Stops Halaxy's error reporting service (Sentry) loading or sending anything from our PCs, so errors and requests from our scripts don't reach Halaxy. Loads straight after the health check.

## Names and groups, 12 Nov 2026 (beta)
- Every script is now named "UPC <Group>: <Name>" (Billing, Patients, Calendar, Look, System), and Script settings and the loader panel list them under their groups (CH, 12 Nov 2026). Every beta script's version goes up one step for the new name.
- Files renamed to match their names: bill-funder to invoice-funder, funder-chaser to insurer-payments-due, check-ins to open-ended-patients, survey-feedback to feedback-alerts, halaxy-mobile to mobile-layout, textarea-autogrow to text-boxes, email-html-source to email-html. Each carries `@upc-was` with its old file name; `tools/promote.py` removes the old stable file when the new one is promoted.
- Loader 1.3.0: lists scripts under their groups, and moves a renamed script's switch (on or off on that PC) and saved settings to the new file name. Script settings 0.1.1 lists by group too.

## Bank statement

### 0.1.1 (11 Nov 2026, beta)
- Sign-in check and storage from the core library. No change in what it does.

### 0.1.0 (11 Nov 2026, beta)
- New (CH, 10 and 11 Nov 2026): Finances > Bank statement, CH only for now. Open the month's Starling statement (PDF; read in the browser, nothing uploaded or kept). The reading is checked against the statement's running balance. Each insurer credit (a transfer from the old account naming an insurer counts as that insurer) is matched to the insurer's unpaid invoices dated on or before it: first the invoice(s) whose number is in the bank reference, if they add up (a reused old reference falls through to the rest, and says so); then the invoices one remittance covers (from the comment Remittances leaves on each), preferring the remittance whose reference is the bank reference, then the one dated within a few days of the payment (a remittance far from the bank date is offered, not ticked); then one invoice for the whole amount; then the only set of invoices that adds up. Several answers are offered to choose from. A credit naming a patient's invoice (a patient paying by transfer) is left out. After confirming, each invoice is marked paid as Direct Deposit on the bank date, with a note of the insurer, date and reference, and the result is checked. Recorded credits are remembered on the PC. This is the only place payments are recorded (CH's rule: only once the bank shows the money).

## Branding

### 2.9.2 (11 Nov 2026, beta)
- Hides Reports > Medicare in the menu (Australian only; CH). Hidden whether the branding is switched on or not.

## Custom Reports

### Retired from beta (11 Nov 2026)
- CH: what it was used for is now done by its own tools (Ready to bill, Insurer payments due, Remittances and so on). Removed from beta; it stays on stable until Insurer payments due goes to stable, then it's removed there too.

### 0.7.0 (7 Nov 2026, beta)
- Halaxy card headers on the Report and Filters sections, and Halaxy's page buttons in the toolbar.

### 0.6.1 (6 Nov 2026, beta)
- Its menu item no longer shows as highlighted on the Finance reports page (it copied Finance's highlight).

## Insurer payments due

### 0.1.3 (11 Nov 2026, beta)
- Sign-in check and storage from the core library. No change in what it shows.

### 0.1.2 (11 Nov 2026, beta)
- Fix: the menu item didn't appear on live Halaxy. The script starts early, before Halaxy has filled in who's signed in, so it decided the page wasn't CH's. It now keeps looking for 20 seconds, and also reads the name in Halaxy's top bar.

### 0.1.1 (11 Nov 2026, beta)
- Renamed from Funder chaser (CH's choice): the menu item, page and script name. Nothing else changed.

### 0.1.0 (11 Nov 2026, beta)
- New (CH, 10 and 11 Nov 2026): Finances > Funder chaser, CH only for now. Insurer invoices (billed to the insurer itself) marked Issued that still have something to pay 30 days or more after their invoice date, oldest first, with a count on the menu. A remittance attached doesn't take an invoice off the list; only the payment does. Funder invoices still Active after 30 days are shown greyed (perhaps never submitted) and not counted. One request: Halaxy's Unpaid Invoices report, read back 18 months. Reads only; no tasks.

## Open-ended patients

### 0.1.4 (11 Nov 2026, beta)
- Open-ended wording and the calendar come from the core library (shared with Patient statuses and Review requests). Patients are read again once, as the "not ..." rule now also covers "not yet" and "before".

### 0.1.3 (11 Nov 2026, beta)
- Fix: the menu item didn't appear on live Halaxy. The script starts early, before Halaxy has filled in who's signed in, so it decided the page wasn't CH's. It now keeps looking for 20 seconds, and also reads the name in Halaxy's top bar.

### 0.1.2 (11 Nov 2026, beta)
- Renamed from Check-ins (CH's choice): the menu item, page and script name.

### 0.1.1 (11 Nov 2026, beta)
- No link with Review requests (CH, 11 Nov 2026): the Review request column is gone and follow-ups aren't read.

### 0.1.0 (11 Nov 2026, beta)
- New (CH, 11 Nov 2026), the list only: Patients > Check-ins, CH only for now. Patients last seen 3 weeks to 3 months ago, with nothing booked and their last appointment not cancelled or missed, whose latest note leaves treatment open-ended ("open return", "open appointment", "book again if needed", "see how things go", "come back if needed", "see as needed" and similar; negations cancel). Shows the wording found and a link to the note. Count on the menu. Note text is never kept, only which wording was found (kept a week). Sends nothing.

## Patient statuses

### 0.2.2 (11 Nov 2026, beta)
- Runs every 3 hours instead of every 30 minutes, and reads a patient's latest note again only after a new appointment or a change to its note: far fewer requests to Halaxy.
- "Treatment finished" wording is the core library's, shared with Review requests (adds "independent with exercises" and "continue exercises independently").

### 0.2.1 (11 Nov 2026, beta)
- The same timing fix as Insurer payments due 0.1.2: it keeps looking for CH's sign-in for 20 seconds rather than deciding at once.

### 0.2.0 (11 Nov 2026, beta)
- Automatic (CH, 11 Nov 2026: "lets just automate this now and remove the menu"): statuses are updated in the background while CH is signed in, at most every 30 minutes, at most 40 a run. The menu item and page are gone; "Patient statuses: recent changes" (Script settings or the Tampermonkey menu) lists the last 100 changes and any that failed.
- Insurance appointment types: an appointment booked with an active type titled Insurance or Referral counts as funded, fee or not. The type is read from the appointment's title, which starts with it (its colour as a fallback). Archived types (Appointment Available) are ignored.
- The patient's name is taken from after the type in such titles.

### 0.1.1 (11 Nov 2026, beta)
- Contacts (only another patient's contact, hidden from searches) who have an appointment, say booked online, are moved to Current, Claimant or Discharged by the same rules (CH, 11 Nov 2026).
- Funded or not now also comes from the fee's own funder in Halaxy's fee list. The appointment type sets the fee, so an online booking counts as funded before any claim exists. A claim on the invoice still counts too.

### 0.1.0 (11 Nov 2026, beta)
- New (CH, 11 Nov 2026): Patients > Patient statuses, CH only for now. Suggests Current, Claimant or Discharged where a status looks out of date, with why, and changes them only with Change or Change all after confirming. Booked: Current if the booked fee is self-funded, Claimant if funded (its invoice is linked to an insurance claim); this also brings back discharged patients who book again. Nothing booked: Discharged after 6 weeks without an appointment (open-ended patients too), or sooner if the last note says treatment has finished. Review is never suggested or changed (set by hand), nor any other status. The change is made on the patient's Edit page, only if it still shows what was listed. Once the suggestions prove right, the plan is to make the changes automatically.

## Mobile layout

### 2.18 (11 Nov 2026, beta)
- Joins the clinic's script set (CH's stand-alone Halaxy mobile 2.17), so the loader keeps it up to date. It switches itself on only on phone-sized screens (the shorter side 600 pixels or less), and does nothing on PCs; ?hxm=1 on a Halaxy address still forces it on for testing. Guarded against running twice, and waits for the page if it starts before the page exists. Otherwise unchanged.

## Stable release, 11 Nov 2026

Confirmed on live Halaxy by CH and promoted: core 0.1.28, health check 1.1.23, Remittances 0.3.2, Review requests 0.5.0 (new on stable), Feedback alerts 0.1.1 (new on stable), Task stamps 0.1.3 (new on stable). Held on beta: Portal fill (AXA with several fees not yet tried) and Invoice Funder 0.8.x (the Billed total not yet checked).

## Moved to the clinic PCs (stable), 10 Nov 2026 (night)

CH confirmed on live Halaxy: Script settings 0.1.0 (in the account menu; stable PCs need loader 1.1.0, which Tampermonkey fetches by itself) and health check 1.1.15.

## Moved to the clinic PCs (stable), 10 Nov 2026 (evening)

CH confirmed on live Halaxy: core library 0.1.19, Invoice Funder (bill-funder) 0.7.3, Remittances 0.3.1, Ready to bill 0.3.0, calendar controls 2.11, Rebate Sync 0.2.0 and health check 1.1.13.

## Moved to the clinic PCs (stable), 9 Nov 2026 (evening)

Health check 1.1.9 (CH), which also brings 1.1.8's add-task check and the table builder false alarm fix.

## Moved to the clinic PCs (stable), 9 Nov 2026 (afternoon)

Health check 1.1.6, then 1.1.7, at CH's request, so the clinic PCs stop reporting the check-response status as a problem.

## Moved to the clinic PCs (stable), 9 Nov 2026

Confirmed by CH on live Halaxy: core library 0.1.7, health check 1.1.4, Outstanding Actions 0.5.3, calendar controls 2.10, Alerts 1.0.0, Custom Reports 0.7.0, HTML source for emails 0.4. Arrival chime and Chat alert retired from stable (replaced by Alerts). `tools/promote.py` added for promotions.

## Task stamps

### 0.1.3 (11 Nov 2026, beta)
- Also an appointment's Comments in the calendar (CH, 11 Nov 2026), the same stamp and bullets.
- The stamp now goes in when you first click (or tab) into the box, not when the pop-up opens, so a task or appointment that's only opened, moved or given a new status is left exactly as it was.
- Tells the health check if the appointment pop-up turns up without its Comments box.

### 0.1.2 (11 Nov 2026, beta)
- The stamp is now "2026-11-11 15:45 CH": a colon in the time, nothing after the initials (CH's choice, 11 Nov 2026). The first style ("2026-11-11 15-45 CH:") is still recognised.

### 0.1.1 (11 Nov 2026, beta)
- Bullets in the task comment box, like a rich text list (CH, 11 Nov 2026): the stamp is followed by a "- " line; Enter on a "- " line starts a new one (in the middle of a line it splits it); Enter on an empty "- " ends the list; Enter straight after a stamp you type starts a list; Shift+Enter is a plain new line; Backspace on an empty "- " takes it off. Undo works as normal. Empty "- " lines left at the end are taken off on Save.

### 0.1.0 (11 Nov 2026, beta)
- New (CH, 11 Nov 2026): in Halaxy's add-task and edit-task pop-ups, the comment gets a stamp with the date, time and the signed-in person's initials ("2026-11-11 15-49 CH:") and a new line, under what's already there (after a blank line). The first click into the box puts the cursor under the stamp. Saved without typing after it, the empty stamp is taken off. Not stamped twice if the comment already ends with your stamp from the last 5 minutes.

## Portal fill

### 0.1.15 (11 Nov 2026, beta)
- A fill that fails on the portal now sends CH his task from any Halaxy page open on the PC. Before, the task was only sent if that funder invoice was still open, so closing it meant no task, even though the portal said CH had been notified. The funder invoice's own page still gets the first go; only one task is sent.

### 0.1.14 (11 Nov 2026, beta)
- The task CH gets when a fill stops is written the new way (core 0.1.27): stamped, one point per line.

### 0.1.13 (11 Nov 2026, beta)
- Bupa: picks "Urmston Physio Clinic" as the treatment's Provider name. With more than one provider on the claim Bupa leaves it at "Please select...", and refused the treatment (CH, 11 Nov 2026).
- When Bupa refuses a treatment, the fill quotes Bupa's actual messages ("Provider Name is required"), not a styled heading ("Add treatments").

### 0.1.12 (11 Nov 2026, beta)
- AXA opens its invoice form in a new tab, leaving the first tab behind. That tab used to time out after a minute, report a failure (sending CH a task) and stop the Halaxy side waiting, so "Mark Issued?" was never asked even though the fill finished in the new tab. Now the first tab steps aside once the form tab has the claim ("carried on there; you can close this tab"), and only reports a failure if the form never opens.

### 0.1.11 (11 Nov 2026, beta)
- AXA: the legal name now comes from the patient Edit page's own name fields (forename and surname; the preferred name is a separate field there), confirmed by a capture on live Halaxy. One less request than 0.1.10's General page read.

### 0.1.10 (11 Nov 2026, beta)
- AXA: the patient's legal name (the "Legal Name" row on their General page), not the preferred name (CH, 11 Nov 2026). If the legal name can't be found, the name is highlighted for checking and the message says why.
- AXA condition: just the condition, without clinical detail (CH: "lower back pain, dull achy quality" becomes "Lower back pain"). The first phrase is kept; duration, onset and description are dropped; (L) and (R) become left and right.
- AXA address: the postcode written properly ("m419el" becomes "M41 9EL").

### 0.1.9 (11 Nov 2026, beta)
- Bupa reloads the treatment form when a procedure is chosen (CH, 11 Nov 2026). The fill now sets Bupa's lists first (procedure, then place of service), only when they aren't already right, and if the page reloads it carries on from the reloaded form; the dates, quantity and fee are typed last, just before Save.
- When the fill asks you to choose a procedure or impairment, it carries on by itself once you've chosen (whether or not Bupa reloads the page), and presses Save.

### 0.1.8 (11 Nov 2026, beta)
- Fixes a false stop on Bupa's treatment form ("Bupa didn't accept treatment 1: "*""): Bupa's red required-field stars were read as an error message. Only an error with wording now counts.
- If Bupa hands the treatment form back without saving and without a message, the fill tries twice more, then stops (and CH gets a task) rather than going round in a loop.

### 0.1.7 (11 Nov 2026, beta)
- While the fill is working on a portal page, the page is covered (a grey layer, with the progress in the middle and a Stop button) so a click or key press can't interfere (CH, 11 Nov 2026). The cover goes as soon as it needs you: log in, choose a procedure, check and submit, or when it stops.
- A page that sits unchanged under the cover for a minute counts as a failure: the fill stops, uncovers the page and CH gets a task.

### 0.1.6 (11 Nov 2026, beta)
- Bupa: a treatment form that comes back while saving only counts as refused when Bupa shows an error message; the fill then stops quoting it (and CH gets a task). Without a message (the page refreshed or reopened), the form is filled again and the fill carries on. On the live run, a refresh was wrongly taken for a refusal ("Bupa didn't accept treatment 1").

### 0.1.5 (11 Nov 2026, beta)
- Bupa: the procedure is found by Bupa's code anywhere in its wording (CH: "make sure AA360 that appears in the Halaxy invoice also appears somewhere in one of the dropdown options"). The code is taken from the fee's Item Code, which reads like "Bup-IA (AA360)"; 0.1.4 compared the whole Item Code and found nothing on the first live run.
- Fee descriptions lose Halaxy's " - Patient Invoice UPC-..." ending (seen live), so AXA's treatment description is just the fee's name.

### 0.1.4 (11 Nov 2026, beta)
- Bupa: the procedure is chosen by code (CH, 11 Nov 2026): the Halaxy fee's Item Code is Bupa's procedure code (AA360, AA361 ...), so the procedure starting with that code is picked. If the code isn't in Bupa's list, the box is highlighted for you to choose, saying so. Matching by wording (0.1.3) is gone.

### 0.1.3 (11 Nov 2026, beta)
- Bupa: once the last pre-populated treatment is removed, Bupa opens a new treatment by itself; the fill now carries on from there (it stopped with "A treatment is open" on the first live run).
- Bupa: the procedure is the fee (CH, 11 Nov 2026). For each Halaxy fee, the procedure whose wording matches it (initial consultation or assessment; follow-up) is chosen. If none, or more than one, fits, the box is highlighted for you to choose, then you press Save and the fill carries on.
- Bupa: if Bupa doesn't accept a saved treatment, the fill stops (and CH gets a task) instead of waiting.

### 0.1.2 (11 Nov 2026, beta)
- Bupa: you log in yourself again. Bupa's log-in is on a separate site (identity.provider.bupa.co.uk), and CH agreed logging in by hand is simpler and safer than having the script press it there. Once you're in, the fill carries on by itself from Providers Online.

### 0.1.1 (11 Nov 2026, beta)
- Bupa: presses Log in once Firefox has filled in the saved log-in (CH: "can you log in as part of the flow"). The password is never read or kept, only whether the box has something in it. If Bupa refuses it, the fill stops rather than trying again.
- A fill that fails, in Halaxy or on the portal, now sends CH a task on the funder invoice ("Portal fill stopped: ...", with the reason), and the person filling is told he has been notified and will pick it up (CH, 11 Nov 2026). The Stop button doesn't.
- The AXA payee email and phone are the clinic's own, so they're built in (CH: "there is nothing secret"); Script settings > Portal fill: settings can still change them on a PC. The repository check now allows the clinic's own email domain.

### 0.1.0 (11 Nov 2026, beta, with core 0.1.26 and loader 1.2.0)
- New (CH's steps, 11 Nov 2026). "Fill on the AXA portal" / "Fill on the Bupa portal" in the Bill To box of a Bupa or AXA funder invoice, and at the end of Invoice Funder. Reads the claim from Halaxy (the funder invoice's fees, number without the leading 0 and date; the claim's membership and authorisation numbers; the patient's name without title, date of birth, and address with postcode from the Edit page, read only; for AXA a condition from the first line under "Subjective:" in the notes for that claim), passes it to the portal tab through the loader on this PC, and opens the portal.
- AXA: membership number, Submit invoice, then the form: Therapist, payee details (Script settings > Portal fill: settings, asked for the first time), ICS code NA, one fee per treatment line (Outpatient, 1 unit), "add another treatment line" for each further fee. The condition is highlighted to check.
- Bupa: waits for the log-in, Reject all on the cookie box, Create an invoice, set-up (invoice number, first treatment date, pre-auth number), Pre-Auth Summary, checks Urmston Physio Clinic is the provider, removes pre-populated treatments, adds one fee per treatment (Consultant rooms, 1 session) leaving Bupa's impairment and procedure code, and stops on Confirm and Submit (warning if Bupa's total differs).
- Never presses Submit. Stops, saying what, at anything it doesn't expect. Once the portal shows its "submitted" message, Halaxy asks whether to mark the funder invoice Issued; the claim is then cleared from the PC (and after 4 hours in any case).

## Feedback alerts

### 0.1.2 (11 Nov 2026, beta)
- Fix: could skip its checks if Halaxy filled in who's signed in late (now waits up to 20 seconds).

### 0.1.1 (11 Nov 2026, beta)
- Task comments stamped "date time Feedback alerts:", one point per line starting "- " (core 0.1.27).

### 0.1.0 (11 Nov 2026, beta, with core 0.1.24)
- New (CH, 11 Nov 2026: "less than positive Feedback Request survey submissions flagged to me"). Every 2 hours on CH's sign-in, new responses to the Feedback Request survey ("How Was Your Appointment?") from the last 14 days are read. Below expected (25 or less), or Satisfactory (26 to 31) with a comment, becomes a task for CH on the patient's profile, added without asking: titled with the level and score, High for Below expected, due that day, with the answers (as 1 to 5), the comment and the response number. Completing the task marks it dealt with, on every PC.
- The patient is found with Halaxy's patient search by name, and the response's date of birth picks the right one. If that isn't certain, no task is added; the response is counted on Reports > Surveys and listed in Script settings > Feedback alerts: show results, with a link to the Responses page.
- Never twice: the patient's tasks are checked for the response number first. Only the response number, score band and outcome are kept on the PC; names and answers are read from Halaxy when needed.

## Review requests

### 0.5.1 (11 Nov 2026, beta)
- Fix: could miss appearing if Halaxy filled in who's signed in late (now waits up to 20 seconds, like the newer scripts).
- "Finished" wording and the calendar come from the core library. "See as needed" is now shown under its own name rather than as "discharged" (it still counts as finished). Patients are read again once.

### 0.5.0 (11 Nov 2026, beta, with core 0.1.24)
- Feedback Request survey (CH, 11 Nov 2026): the patient's latest response from this course of treatment, matched by name and checked against their date of birth. Excellent (32 to 35) counts for a review request; Below expected (25 or less) counts against. Shown in the reasons, with a Feedback survey link under Check first. Everyone is read again once, as the signs have changed.

### 0.4.2 (10 Nov 2026, beta, with core 0.1.23)
- Review requests now go at 10:30 UK time. Halaxy reads a follow-up's date and time as Sydney time, whatever the practice's time zone: 11-Nov 10:30 entered went out at 23:30 UK time on 10-Nov (CH confirmed they go at the time the list shows). The time is now entered as Sydney's clock reads at 10:30 UK time (21:30 in winter), and the time on the list is checked afterwards: if it isn't 10:30 UK time, the page says so.

### 0.4.1 (10 Nov 2026, beta, with core 0.1.22)
- A sent request said "Halaxy accepted the follow-up, but it does not show in Tasks & Follow-Ups" although it did: follow-ups added from the patient's profile have no "Linked To" note, and the patient is in Assigned To. The patient now comes from assignedToUrl, so the check passes and anyone already sent one is left out.
- The follow-up template is no longer imported, only the Review Request email template: with the template, Halaxy set its own send time (a request sent at 21:30 was scheduled for 23:30). The reminder now needs only a "Review Reminder" email template.

### 0.4.0 (10 Nov 2026, beta)
- Review requests are scheduled for the next weekday at 10:30 (at least 15 minutes ahead), the late-morning weekday slot review sellers' data favours (CH: "whatever creates the least work and drives the most conversions"). The confirmation says when, and the row shows it.
- Optional reminder: if Halaxy has a follow-up template and an email template called "Review Reminder", a reminder is added for a week later at the same time. Without them, nothing more is sent. Both can be cancelled in Tasks & Follow-Ups before they go.

### 0.3.2 (10 Nov 2026, beta, with core 0.1.21)
- Send review request was refused live ("Scheduled date must be in the future"): the follow-up is now scheduled for the next 5 minutes from 10 minutes' time. When Halaxy refuses something, only its own reason is shown, not the form's list of required fields.

### 0.3.1 (10 Nov 2026, beta)
- A tab closed or reloaded mid-check no longer holds the page on "Checking in another tab" for up to 10 minutes: the checking tab renews its claim as it goes, and a lapsed one is taken over after 2 minutes. Each patient's result is kept as soon as it's read, so a stopped check isn't wasted. The waiting tab shows the other tab's progress ("12 of about 60").
- Against narrowed after the first live list (25 under Worth a look): only "referred to GP/consultant/for a scan...", "awaiting an MRI/surgery", "getting/feeling worse", "had a flare-up", "still painful", "not fully better", "no better". Plain mentions such as "worse on stairs", "no need for a scan" or "discussed injection options" no longer count, and "no flare-up" doesn't either. Patients are read again once with the new rules.

### 0.3.0 (10 Nov 2026, beta)
- A "Check first" column with links to the notes and Progress Update form behind each suggestion (Last note, Previous note, Progress Update, with their dates), opening in a new tab, so they can be read before sending (CH).

### 0.2.0 (10 Nov 2026, beta)
- Asks while it's fresh (CH): from the day after the last visit when the notes say treatment has finished (discharged, goals met, self-managing, see as needed), otherwise once 2 weeks have passed with nothing booked. Nobody last seen over 4 weeks ago (was 2 to 8 weeks).

### 0.1.0 (10 Nov 2026, beta)
- New: Patients > Review requests, for CH only, with a count on the menu item. Patients last seen 2 to 8 weeks ago with nothing booked, whose latest Progress Update form (+4 or +5) or last two clinical notes show a good outcome ("100% better", "pain-free", "back to running", "goals met", "discharged" and so on). Mixed signs ("not 100%", "flare-up", "referred to GP", a scan or injection) are listed greyed under Worth a look.
- Left out: anyone already sent a Review Request follow-up, labelled No review request, under 16, owing money on their own invoices, or whose last appointment was cancelled or missed.
- Send review request: Halaxy's Add Follow-Up with the Review Request templates, by email, now, after confirming; checked in Tasks & Follow-Ups afterwards. Don't ask: adds the No review request label on the patient's Edit page, sending everything else back unchanged, and checks it afterwards.
- Notes are read in the browser only; only the kinds of phrase found are kept, never the note text. Each patient's result is kept for a week; the count refreshes at most every 12 hours.

## Core library

### 0.1.31 (11 Nov 2026, beta)
- `UPC.rebate.plan` can carry other changes to the patient fee in the same save (Rebate sync).
- New shared parts, so scripts stop carrying their own copies: `UPC.user` (who's signed in, with the 20-second wait for Halaxy to fill it in, and initials), `UPC.storage` (per-PC working state), `UPC.calendar.appointments` (one standard calendar window per page, shared by Patient statuses, Open-ended patients and Review requests for 15 minutes) and `UPC.wording` (one set of note phrases: finished, open-ended, and the "not ..." rule).

### 0.1.30 (11 Nov 2026, beta)
- New `UPC.invoice.payOffline(id, {method, date, amount, note})`: records a payment the way the invoice's Mark as Paid pop-up does, only if the invoice still has that much outstanding, and checks the outstanding went down by the amount. Used only by Bank statement.

### 0.1.29 (11 Nov 2026, beta)
- `UPC.patient.setStatus(linkPaGId, from, to)`: sets the status on the patient's Edit page (patientdetailmain[linkPaG][customStatus], captured 11 Nov 2026) with everything else sent as Halaxy filled it, only if it still reads `from`, and checks it afterwards.

### 0.1.28 (11 Nov 2026, beta)
- Script task stamps in the new style: "2026-11-11 15:45 Portal fill", on its own line, with the "- " points below.

### 0.1.27 (11 Nov 2026, beta)
- Tasks added by scripts (CH, 11 Nov 2026): the comment starts with a stamp, "2026-11-11 15-45 Portal fill:", then each statement on its own line starting "- ". `UPC.tasks.stamp(by)` and `UPC.tasks.comment(by, lines)`; `addToInvoice` / `addToPatient` take `by` (the script's name) and `comment` as lines.

### 0.1.26 (11 Nov 2026, beta)
- UPC.invoice.parse: each fee's description (on an organisation invoice, the last description cell, without the Patient column's script) and `billToName` (the funder in an organisation invoice's Bill To box).

### 0.1.25 (11 Nov 2026, beta)
- Patient search sends the practice number from the page address, as Halaxy's search box does (live check: the number tried first before got an HTML page back, costing a wasted request).

### 0.1.24 (11 Nov 2026, beta)
- UPC.surveys: list() (Reports > Surveys > Responses: /report/survey/feedback-data), response(id) (/report/survey/view/{id}: total, level, date of birth, answers) and band() (Excellent, Satisfactory, Below expected).
- UPC.patient.find(name, dob): Halaxy's patient search (/a/magic/lookup/patient); the date of birth picks between patients with the same name; null unless certain. UPC.patient.nameKey().
- UPC.tasks.forPatient() and addToPatient() (the profile's Add Task: /task/new/linkPaG/{id}, tasks at /task/linkPaG/{id}/list-data), sharing addToInvoice's steps; a task can carry a `key` it is recognised by.

### 0.1.23 (10 Nov 2026, beta)
- `UPC.followUps.add` enters the time as Sydney time (Halaxy's follow-up quirk) and checks the listed time against the one asked for.

### 0.1.21 (10 Nov 2026, beta)
- `UPC.followUps.add` schedules 10 minutes ahead by default (Halaxy refuses a time that isn't in the future). `expectRefresh` reports Halaxy's own error list when there is one.

### 0.1.20 (10 Nov 2026, beta)
- `UPC.notes.items` and `UPC.notes.text` (a patient's notes list and a note's text), `UPC.followUps.list` and `UPC.followUps.add` (Tasks & Follow-Ups), `UPC.patient.details`, `UPC.patient.invoices` and `UPC.patient.addLabel`. Confirmed against live captures, 10 Nov 2026.

### 0.1.19 (10 Nov 2026, beta)
- `UPC.forms.list(linkPaGId)` (a patient's filled forms, from their notes list) and `UPC.forms.answers(id)` (question and answer pairs), confirmed live 10 Nov 2026.

### 0.1.18 (10 Nov 2026, beta)
- `UPC.reports.unpaidLines(start)`: Halaxy's Unpaid Invoices report as one row per fee line (columns confirmed live 10 Nov 2026), invoice-level cells carried to every line. `UPC.reports.pendingInvoiceIds()`: invoices Halaxy lists as Pending. `UPC.dayLabel` and `UPC.parseDay` for Halaxy's dates.

### 0.1.17 (9 Nov 2026, beta)
- The invoice reader keeps each attachment's whole row (the first cell is the date, not the file name). `files.attachToInvoice(..., { skipIfAttached })`.
- `ui.menuItem` / `ensureMenuItem` take a section (default Reports) and an href function.

### 0.1.16 (9 Nov 2026, beta)
- `UPC.tasks.addToInvoice(id, task)` and `UPC.tasks.forInvoice(id)`, through Halaxy's own add-task pop-up (`task/new/invoice/{id}`); confirms the task shows on the invoice's task list.

### 0.1.15 (9 Nov 2026, beta)
- Fix: when the insurer paid nothing for a fee, the excess fix removed the fee from the funder invoice and then stopped on the £0.00 Halaxy left waiting to bill (live, UPC-37794 / UPC-37382). It now re-bills £0.00, so the fee stays on the funder invoice at £0.00, dated as the patient fee.

### 0.1.14 (9 Nov 2026, beta)
- Excess fixes (Remittances): when Halaxy copied a fee onto the funder invoice a day or two out, the patient fee is still found (the one same-item fee within two days that no other funder line claims); anything ambiguous still stops. The error now lists the patient invoice's fee dates. Live failure 9 Nov: "Could not find the matching line on UPC-37382".
- After re-billing part of a fee, the new funder line's date is corrected to the patient fee's date if Halaxy slipped it.

### 0.1.13 (9 Nov 2026, beta)
- `UPC.invoice.setSettings(id, changes)`: any invoice settings fields through the cogwheel, others unchanged, confirmed by re-reading.
- `UPC.invoice.setLineDate(lineId, date)`: a fee's date (`form[date]`, confirmed live), confirmed by re-reading.

### 0.1.11 (9 Nov 2026, beta)
- `UPC.invoice.setLineAmount(..., { lowerRebate: true })` lowers the funder rebate with the amount, only while the invoice still shows Invoice Funder; confirms by re-reading the fee's form.

### 0.1.10 (9 Nov 2026, beta)
- Version label sits after a left-hand button in pop-up button rows.

### 0.1.9 (9 Nov 2026, beta)
- `UPC.invoice.setLineAmount(invoiceId, lineId, pence)`: sets a fee's amount through its edit pop-up, other fields unchanged; refuses a fee with a funder rebate above the new amount; checks the result.

### 0.1.8 (9 Nov 2026, beta)
- `UPC.http.fragment` (HTML as Halaxy's pop-ups request it) and `UPC.appointment.notes(id)` (the appointment's comments).

### 0.1.7 (7 Nov 2026, beta)
- Amounts written as Halaxy writes them (£ 40.00) everywhere.
- Pop-ups can sit above Halaxy's own pop-ups (for steps that start from one) and come in Halaxy's narrower size.

### 0.1.6 (7 Nov 2026, beta)
- Pop-up close cross sized and placed by Halaxy's own style.

### 0.1.5 (7 Nov 2026, beta)
- `UPC.ui.dialog` and `UPC.ui.btn`: pop-ups and buttons built from Halaxy's own classes, with a small stylesheet scoped to our elements.

### 0.1.4 (7 Nov 2026, beta)
- The invoice reader finds the patient from the patient's own page link, not the edit link that comes first on the card. Bill funder stopped on live invoices because of this.

### 0.1.3 (7 Nov 2026, beta)
- `UPC.invoice.status(id)` and `UPC.invoice.setStatus(id, status)`: read and set an invoice's status through its settings pop-up (cogwheel), sending every other setting unchanged and checking the result.

### 0.1.2 (7 Nov 2026, beta)
- The invoice reader also returns, for patient invoices: patient, claim, funder, whether Invoice Funder is still available, the appointment behind each fee, and the authorisation position ("3rd of 5 appts").

### 0.1.1 (6 Nov 2026, beta)
- Pages such as Remittances now cover the whole content area between the side menu, top bar and footer, so nothing from the Halaxy page underneath shows through (the Finance reports title, banner and controls did before). The menu highlights only the tool, not the page underneath, and puts Halaxy's highlight back on leaving. Menu items added by scripts no longer copy Halaxy's highlight.

### 0.1.0 (6 Nov 2026, beta)
- window.UPC: Halaxy requests, invoice reading and lookup, rebate moves, invoice attachments, CDN loading, menu and page helpers.
- Request pacing shared by all scripts on a PC, with a pause when Halaxy says it is busy.

## Health check

### 1.1.34 (11 Nov 2026, beta)
- Its own requests (the daily checks) go through the core library's pacing once that has loaded, sharing the PC's request budget with the other scripts.

### 1.1.33 (11 Nov 2026, beta)
- Checks the Mark as Paid pop-up (read only) has its fields and a Direct Deposit payment method, for Bank statement. Bank statement added to the script names.

### 1.1.32 (11 Nov 2026, beta)
- The table builder check (only Custom Reports used it) is gone, with Custom Reports retired.

### 1.1.31 (11 Nov 2026, beta)
- Checks the appointment types list (title, colour, status) for Patient statuses.

### 1.1.30 (11 Nov 2026, beta)
- The fee list check also needs feeNumber (Patient statuses matches the invoice's item code to it).

### 1.1.29 (11 Nov 2026, beta)
- Patient statuses added; the patient Edit page check also looks for the status field.

### 1.1.28 (11 Nov 2026, beta)
- Check-ins' new name, Open-ended patients.

### 1.1.27 (11 Nov 2026, beta)
- Funder chaser's new name, Insurer payments due.

### 1.1.26 (11 Nov 2026, beta)
- Check-ins no longer uses the follow-ups list.

### 1.1.25 (11 Nov 2026, beta)
- Funder chaser and Check-ins added to the script names; the follow-ups list check lists Check-ins too.

### 1.1.24 (11 Nov 2026, beta)
- Mobile layout added to the script names.

### 1.1.23 (11 Nov 2026, beta)
- Task stamps added to the script names; the add-task pop-up check now lists Task stamps and Portal fill too.

### 1.1.22 (11 Nov 2026, beta)
- A patient's Invoices tab (/patient/invoice/{patient}/) is no longer checked as an invoice page. It reported "Invoice page layout has changed" (#invoiceLines, #invoicePayments) wrongly.

### 1.1.21 (11 Nov 2026, beta)
- The patient Edit page check also looks for the legal name fields (forename, surname), which Portal fill now uses.

### 1.1.20 (11 Nov 2026, beta)
- Daily check of the patient Edit page's address and postcode fields (Portal fill). Portal fill added to the script names.

### 1.1.19 (11 Nov 2026, beta)
- The patient search check asks as Halaxy's search box does (with the page's practice number). 1.1.18 reported "Patient search has changed" wrongly.

### 1.1.18 (11 Nov 2026, beta)
- Daily data checks for Feedback alerts: the survey responses list and a response's total, level and questions; Halaxy's patient search; a patient's add-task pop-up and task list. Feedback alerts added to the script names.

### 1.1.17 (11 Nov 2026, beta)
- Shown only to Carl Healy (CH: "just show health check on my account"): the notice and "Health check: show results" in Script settings appear only on his sign-in. The checks and script errors are still collected on every sign-in and kept on that PC, so they show when CH next signs in there. If the page doesn't say who is signed in (Halaxy may have changed), it shows rather than hides.

### 1.1.16 (10 Nov 2026, beta)
- The follow-ups check looks for assignedToUrl (the patient), which Review requests now reads.

### 1.1.15 (10 Nov 2026, beta)
- Checks the follow-ups list daily (Review requests), and knows Review requests by name.

### 1.1.14 (10 Nov 2026, beta)
- Checks Halaxy's account menu (#practitioner-select), where Script settings goes, and knows Script settings by name.

### 1.1.13 (10 Nov 2026, beta)
- Knows Forecourt lights by name.

### 1.1.12 (10 Nov 2026, beta)
- Checks the calendar's appointment template and redraw, and the payment icon class in the calendar data (used by calendar controls 2.11).

### 1.1.11 (10 Nov 2026, beta)
- Knows Ready to bill by name, and shows its message when Halaxy's Unpaid Invoices report changes.

### 1.1.10 (10 Nov 2026, beta and stable)
- A new version clears all of the previous version's results, page checks included. Before, a page result (such as 1.1.8's table builder false alarm on a referral report page) stayed until that kind of page was opened again.

### 1.1.9 (9 Nov 2026, beta)
- Halaxy's table builder is only checked on the Finance report page, where Custom Reports uses it. Other report pages, such as the new appointment report form, don't load it, which gave a false alarm. Remittances no longer listed as relying on it.

### 1.1.8 (9 Nov 2026, beta)
- Daily check of the add-task pop-up (fields, and Carl Healy in the Assign to list). Opening it adds nothing.

### 1.1.7 (9 Nov 2026, beta and stable)
- Re-runs the data check as soon as a new version of the health check arrives, instead of showing the previous version's results until the next daily check. Moved to the clinic PCs at once, so the old check-response notice clears there without anyone pressing Check again.

### 1.1.6 (9 Nov 2026, beta)
- "check-response" is a known appointment status (treated as attended, as before), so it is no longer reported.
- A genuinely new status is reported with the time and date of an example appointment, so it can be found.

### 1.1.5 (9 Nov 2026, beta)
- Daily check of the appointment details pop-up that Bill funder reads comments from.

### 1.1.4 (9 Nov 2026, beta)
- Notice moved to the bottom centre, just above Outstanding Actions' notice, so Halaxy's side panels (such as the patient notes list) no longer hide it. Its panel comes to the front while open.

### 1.1.3 (9 Nov 2026, beta)
- Same fix as Outstanding Actions 0.5.3 for its notice.

### 1.1.2 (9 Nov 2026, beta)
- Same fix as Outstanding Actions 0.5.2 for its notice.

### 1.1.1 (9 Nov 2026, beta)
- The notice has a solid fill, so the page no longer shows through it.

### 1.1.0 (7 Nov 2026, beta)
- Looks like Halaxy: the panel is a Halaxy card with Halaxy buttons; the notice is a Halaxy button.

### 1.0.5 (7 Nov 2026, beta)
- Daily check of the invoice settings pop-up (cogwheel) that Bill funder uses to mark invoices Issued.

### 1.0.4 (7 Nov 2026, beta)
- Knows Bill funder; the invoice page check covers what it reads.

### 1.0.3 (6 Nov 2026, beta)
- Knows the core library and Remittances by name; the reports page check covers Remittances too.

### 1.0.2 (6 Nov 2026, beta)
- Results are saved one at a time, so two Halaxy tabs checking at once no longer overwrite each other (the daily data results went missing this way on first live use).
- If the data check itself stops with an error, that is shown as a problem.

### 1.0.1 (6 Nov 2026, beta)
- Notice and panel sit to the right of Halaxy's side menu instead of underneath it, and follow it when the menu is collapsed or the window resized.

### 1.0.0 (6 Nov 2026, beta)
- Page checks for what calendar controls, Rebate Sync, Custom Reports, the editor scripts, toast alerts, Alerts and branding rely on, run on the pages where they apply.
- Daily data checks (and straight after a Halaxy update) for the fields Outstanding Actions reads, and for appointment or note statuses it doesn't know.
- Records the Halaxy version, collects errors from our scripts and the loader's update problems. Notice bottom left only when something is wrong; Copy details gives structure only.

## Loader

### 1.2.0 (11 Nov 2026)
- Also runs on the Bupa and AXA provider sites, for Portal fill. Only scripts whose own @match names those sites run there; the PC's channel and switched-off scripts come from a copy kept while Halaxy is open, and no update checks are made there.
- `window.__upcLoader.shared(op, key, value)`: passes a value between Halaxy and a portal on this PC through the loader's storage. A value with `forHost` is given back only on Halaxy and that site.

### 1.1.0 (10 Nov 2026, all PCs)
- Scripts' menu items are kept for Script settings in Halaxy (window.__upcLoader.items, run(id)); the Tampermonkey menu gets them only on pages where Script settings isn't running (checked 4 seconds after the page loads). The loader's own "UPC scripts: settings and updates" stays in the Tampermonkey menu.
- Answers Script settings' upc-loader-get and upc-loader-do (switch a script, stable or beta, check for updates) with upc-loader-state.

### 1.0.0 (6 Nov 2026)
- One script per PC that runs every script in the repository and picks up new and changed ones by itself, with a per-PC channel (stable or beta), per-script switches, saved copies for offline use, and refusal of broken updates.

## Script settings

### 0.1.0 (10 Nov 2026, beta)
- New: "Script settings" in Halaxy's account menu (your name, top right), above Log Out (CH). Its pop-up lists every script's options, grouped by script, and the scripts on this PC with their versions, switches, stable or beta, and Check for updates now. Replaces the Tampermonkey menu, which keeps only the loader's own entry as a way in.

## Forecourt lights

### 0.2.1 (10 Nov 2026, stable and beta)
- Reads typed skip dates itself (25-Dec-2026, 25/12/2026 or 2026-12-25), so it runs with the stable core library. Moved to the clinic PCs (CH confirmed it on live Halaxy).

### 0.2.0 (10 Nov 2026, beta)
- Settings choose who is reminded, by who is signed in to Halaxy on that PC (CH). Nobody ticked means anyone.

### 0.1.0 (10 Nov 2026, beta)
- New: reminders for the forecourt and sign floodlights timer (CH). On clinic evenings, from the reminder time: turn the timer on, with the times (sunset for Urmston minus 30 minutes, rounded down to the timer's 15-minute steps, off at 20:45); move the timer's on time when it changes; change the timer's clock after the clocks go forward or back, with a heads-up on the last clinic evening before. The day after a clinic evening, until done: turn the timer off (not when that day is a clinic evening too). In summer, when the lights aren't needed, it says so once, with the date they're next needed.
- Off until switched on per PC from the Tampermonkey menu (Forecourt lights: settings): clinic evenings, off time, minutes before sunset, reminder time, the timer's current on time, dates to skip, and a two-week preview. Halaxy-style pop-up with Done and Remind me later (an hour). Sunset is worked out on the PC: nothing is fetched.

## Ready to bill

### 0.3.1 (11 Nov 2026, beta)
- Fix: could miss appearing if Halaxy filled in who's signed in late (now waits up to 20 seconds).

### 0.3.0 (10 Nov 2026, beta)
- Excess hold reads the patient's answer to "Excess amount:" on their Bupa or AXA Initial Assessment Form (the form nearest the start of the claim) and holds a new claim until the unbilled fees cover it. Shown as "patient-reported excess £ 250.00 (unconfirmed)" and used only to time billing. "None" or 0 means no hold. Aviva and WPA forms don't ask, and a missing or unreadable answer falls back to 2 fees. Two requests per new Bupa or AXA claim, cached for a day.

### 0.2.1 (10 Nov 2026, beta)
- Aviva can be billed mid-treatment too (CH): month end, 3-month-old fees and the excess hold now apply to Bupa, AXA, WPA and Aviva.

### 0.2.0 (10 Nov 2026, beta)
- Only Bupa, AXA and WPA are billed mid-treatment (CH): the month-end and 3-month rules and the excess hold apply to them only. Other funders (Aviva, OPM, 3rd Party Funded and so on) are due when the authorisation is used up or treatment has finished, and otherwise show "Billed at the end of treatment".
- Patients with only cancelled or did-not-attend fees: each fee is listed with its appointment comments and a Set to £ 0.00 button (fee and funder rebate together, after confirming). The Unbilled column shows those fees instead of "0 fees".
- The empty column on the right of the Not due yet table is gone, and dates no longer wrap.

### 0.1.0 (10 Nov 2026, beta)
- New: Finances > Ready to bill, for CH and WP only. Lists insurer patients with unbilled fees (on an Active patient invoice that Halaxy doesn't show as Pending, last 6 months) and says which are due to bill and why: authorisation used up, no visit for 14 days with nothing booked, the last working day of the month, or fees 3 months old or more. Each due patient has an Invoice Funder button that opens their latest invoice with Invoice Funder.
- Not due yet, held for the excess (a new claim with fewer than 2 fees, until the intake form's excess can be read) and did-not-attend-only patients are greyed at the bottom, with links to their invoices.
- A count of due patients on the menu item, refreshed at most every 2 hours in the visible tab and shared by all tabs. One report, one list and one calendar request per check, plus each patient's first and latest invoice (cached for a week). Read-only.

## Invoice Funder (was Bill funder)

### 0.8.1 (11 Nov 2026, beta)
- The "Billed." line gives the funder invoice's own total. It showed one fee's amount (£ 40.00 for five fees, CH, 11 Nov 2026), read from the patient invoice's payment row. A warning shows if the funder invoice total differs from the fees chosen.

### 0.8.0 (11 Nov 2026, beta)
- After billing Bupa or AXA: a "Fill on the Bupa portal" / "Fill on the AXA portal" button opens the new funder invoice, where Portal fill does the rest.

### 0.7.3 (10 Nov 2026, beta)
- "Zero" is now worded "Set to £ 0.00" throughout (CH).

### 0.7.2 (10 Nov 2026, beta)
- Opens by itself on an invoice opened from Ready to bill (address ending #upc-invoice-funder), once.

### 0.7.1 (9 Nov 2026, beta)
- After invoicing the funder: checks each fee's date on the new funder invoice against the patient fee it came from and corrects dates a day or two out (Halaxy copied 13-Oct as 14-Oct on a live run). Fees it can't pair, or further out, are reported for a manual check.
- Sets the funder invoice's date to the day it was created and its due date to 3 months later (Halaxy copies the patient invoice's date and leaves the due date empty).

### 0.6.2 (9 Nov 2026, beta)
- Fix: Zero failed on live Halaxy because a fee on a claim carries its funder rebate before any billing. Zero now sets the fee and its funder rebate to £ 0.00 together (which also clears the funder's row in Payments), but only while the fee's invoice still shows Invoice Funder; a fee on a billed invoice is refused.
- First live billing run (9 Nov): merged three fees, invoiced Bupa on a new organisation invoice, marked the patient invoice Issued.

### 0.6.1 (9 Nov 2026, beta)
- Fix: on an invoice opened from the patient's Invoices tab (/patient/invoice/{patient}/{invoice}), Invoice Funder let Halaxy's own pop-up open instead of this flow. The invoice is now taken from the button itself.

### 0.6.0 (9 Nov 2026, beta)
- One button: Halaxy's own Invoice Funder now opens this flow (titled Invoice Funder), and the separate Bill funder button is gone. Use Halaxy's Invoice Funder, at the bottom left of the pop-up (and on any error), opens Halaxy's original pop-up instead. Without the clinic scripts the button works as Halaxy's.

### 0.5.0 (9 Nov 2026, beta)
- After billing, cancelled and did-not-attend fees that were left out are listed with their comments, each with Keep or Zero (Keep by default). Zero sets the fee to £ 0.00 in its fee edit pop-up, every other field unchanged, after one confirmation, and checks the invoice shows it.

### 0.4.0 (9 Nov 2026, beta)
- Fees already on the open invoice are marked "On this invoice".
- When nothing needs merging, the button reads Bill funder and the confirmation says there is nothing to merge.
- "Not shown" lists each left-out invoice with its date and reason, to match against Halaxy's merge menu.

### 0.3.3 (9 Nov 2026, beta)
- Shows the appointment's comments (cancellation reason, billing notes) under cancelled and did-not-attend fees. They are read from the appointment's details pop-up, as the calendar data leaves them out. Line breaks are kept.

### 0.3.2 (7 Nov 2026, beta)
- Amounts use the core library's Halaxy format.

### 0.3.1 (7 Nov 2026, beta)
- Closer to Halaxy's own pop-ups: same width, table with lines between rows only, dates as 05-Nov-2026 and amounts as £ 40.00, version shown at the left of the buttons.

### 0.3.0 (7 Nov 2026, beta)
- Looks like Halaxy: the button matches Invoice Funder next to it, and the pop-up is built from Halaxy's own pop-up, table and button styles, so it follows Halaxy's theme and the clinic branding. Escape or the cross closes it (not while it is working).

### 0.2.1 (7 Nov 2026, beta)
- Safety stops now show their own message (they showed "U is not a constructor").

### 0.2.0 (7 Nov 2026, beta)
- Marks the merged patient invoice Issued after billing (the cogwheel's Status), so nothing more merges into it. If that step fails, billing is still reported as done, with a note to set Issued with the cogwheel.
- Leaves out fees on invoices whose cogwheel status is Issued (or anything other than Active), read from the settings rather than the page.

### 0.1.0 (7 Nov 2026, beta)
- "Bill funder" button next to Halaxy's Invoice Funder on patient invoices.
- Suggests this patient's fees for the same claim: dated today or earlier and within 6 months, not already billed, not on an Issued invoice. Did-not-attend/cancelled and £0 fees are listed with the appointment's comments but not ticked. Flags fees beyond the authorisation.
- After one confirmation: merges the chosen fees onto the latest of their invoices that holds only chosen fees (Halaxy's Merge invoice fees), checks the result, then uses Invoice Funder once to create a new organisation invoice while keeping the patient invoice. Never uses the existing organisation invoice Halaxy pre-selects.

## Calendar controls

### 2.11 (10 Nov 2026, beta)
- Appointments whose invoice is £0 (package follow-ups, cancelled appointments) show the green paid £ instead of the black unpaid one (CH). The amounts come from one invoice list request for the dates on screen, shared by all tabs and repeated at most every 30 minutes, through the core library's pacing. Display only.

### 2.10 (6 Nov 2026, beta)
- The 30-second check for changes made on other PCs is skipped whenever the calendar was loaded in the last 30 seconds by anything else (Halaxy redrawing, changing date, or a refresh of its own), so the calendar is never loaded twice for nothing.
- The check goes through the core library's pacing and waits while Halaxy has asked scripts to pause.

## Remittances

### 0.3.7 (12 Nov 2026, beta)
- Fix: Bupa lists each treatment, or run of treatments, of an invoice on its own row; only the first row was used ("appears more than once"), so an invoice over several rows was read as billed and paid for its first row only (CH, 12 Nov 2026: UPC-38023 on three rows, read as £ 50.00 billed). The rows of one invoice are now added together, and each row's shortfall goes on the fees in that row's dates, shared in proportion to their amounts (a fee Halaxy dates a day or two out still counts). Notes 1 ("due from the patient") and 2 (excess) both count as the patient's to pay; a mix with an unexplained shortfall is left to a person.

### 0.3.5 (12 Nov 2026, beta)
- Scanned remittances: the amount paid can be corrected as well as the invoice number (CH, 12 Nov 2026: "in case the OCR misreads a 3 as an 8"). One box per line where the insurer lists lines (Aviva), otherwise one for the invoice. Re-check (or Enter) works out the deductions and the patient's share again, checks the invoice with Halaxy, and checks the amounts against the remittance's total again, so the warning goes once they add up. A mistyped amount is refused.

### 0.3.3 (11 Nov 2026, beta)
- The comment on each invoice the remittance is attached to now reads "Insurer reference 2455419; remittance total £ 120.00 over 3 invoices", so Bank statement can tell which invoices one payment covers (CH).

### 0.3.2 (11 Nov 2026, beta)
- The "Bill excess" task comment is stamped "date time Remittances:", one point per line starting "- " (core 0.1.27).

### 0.3.1 (9 Nov 2026, beta)
- With nothing to fix (all paid in full), the button reads "Attach remittance to n invoices" and attaches it, instead of being greyed out.
- Never attaches the same remittance twice: an invoice that already has it is skipped.
- After a run the button is disabled until the remittance is loaded again.
- Moved to Finances in the menu, opening over Halaxy's Invoices page. Older links still work.

### 0.3.0 (9 Nov 2026, beta)
- After an excess fix, adds a task on the patient invoice to bill the patient: assigned to Carl Healy, due today, medium priority, titled "Bill excess: UPC-n (insurer remittance date, ref)", with what the patient owes and which fees moved. Not added twice for the same remittance. If it can't be added, the fix still stands and the log says to add the task by hand.

### 0.2.1 (9 Nov 2026, beta)
- Lines already showing what the insurer paid (done earlier, or by hand) are skipped, so a remittance can be run again safely.
- A remittance line matches a funder line a day or two out when there is no exact date, as Halaxy sometimes dates funder fees a day out and the date is then corrected.

### 0.2.0 (7 Nov 2026, beta)
- Looks like Halaxy: page title, Halaxy cards, tables, buttons and text boxes, and Halaxy's pop-up to confirm. Amounts as £ 40.00.

### 0.1.0 (6 Nov 2026, beta)
- Reports > Remittances. Reads Bupa and WPA PDFs directly and AXA and Aviva scans by in-browser text recognition; cross-checks every remittance against its own totals.
- Matches each UPC number to its organisation invoice; classifies paid in full, excess (moved to the patient), provider shortfall (left for a person) or check.
- Applies excess fixes after one confirmation (revert, rebate, re-bill to the same invoice) and attaches the remittance to each matched invoice as Payment. Never records payments.
- Scanned invoice numbers can be corrected and re-checked on the review screen.

## Alerts

### 1.0.0 (6 Nov 2026, beta)
- Replaces Arrival chime 1.2 and Chat alert 1.4, same sounds and timings.
- Each alert sounds once per PC however many Halaxy tabs are open; a click or keypress in any tab stops the chat alarm in all of them.
- Arrival chime and chat alarm can be switched off per PC from the Tampermonkey menu.

## Added to the repository (6 Nov 2026)

Existing scripts moved here from earlier chats, code unchanged. Only the header changed: repository namespace and update URLs, plus "(beta)" on the beta copies.
- Calendar controls 2.9
- Custom Reports 0.6
- Rebate Sync 0.1.0
- Branding 2.9.1
- Auto-expanding text boxes 1.1
- Toast alerts 1.1
- Arrival chime 1.2
- Chat alert 1.4
- HTML source for emails 0.3

## Outstanding actions

### 0.5.3 (9 Nov 2026, beta)
- The hover state is no longer see-through on live Halaxy: a white backing sits behind the notice, out of reach of Halaxy's button styles (0.5.2's fill lost to Halaxy's hover style).

### 0.5.2 (9 Nov 2026, beta)
- Fix to 0.5.1: the notice is Halaxy's filled red again; only its hover state (an outline) gets a solid fill, so the page no longer shows through when you hover.

### 0.5.1 (9 Nov 2026, beta)
- The notice sits at the bottom centre of the page, clear of the patient side panel and the booking panel's Save button. Its panel opens upwards from there.
- The notice has a solid fill, so the page no longer shows through it.

### 0.5.0 (7 Nov 2026, beta)
- Shows only your own appointments by default ("Your outstanding today"). Tick Show everyone for the whole clinic; each PC remembers it. Replaces Only mine.
- Someone with no appointments of their own, such as reception, sees everyone's, and the panel says so.

### 0.4.0 (7 Nov 2026, beta)
- Looks like Halaxy: the panel is a Halaxy card with Halaxy buttons; the notice is a Halaxy button.

### 0.3.0 (6 Nov 2026, beta)
- With several Halaxy tabs open, only one checks at a time and the others are sent its result, tab to tab (nothing is kept after the tabs close).
- Page changes within a minute of a check, and the 2-minute timer within 2 minutes, reuse the last result instead of checking again. "Check now" and your own saves always check.
- Changes seen on another PC are checked by the tab you're looking at only.
- Requests go through the core library's pacing, and background checks wait while Halaxy has asked scripts to pause.

### 0.2.0 (6 Nov 2026)
- Attendance now uses `appointmentStatus` (blank = normal; cancelled, did-not-attend and similar are excluded). 0.1.0 wrongly used the online booking request status.
- Note status read from the calendar data (`noteStatusCss`), so no request per note.
- Small green dot when nothing is outstanding, so the panel and diagnostics stay reachable.

### 0.1.0 (6 Nov 2026)
- First version: attended appointments with an unpublished note, unpaid self-funded invoices (over £0), grouped per appointment, on every Halaxy page.

## Rebate sync

### 0.3.0 (11 Nov 2026, beta)
- Runs on the core library: its requests are paced like every other script's, and the revert, rebate and re-bill steps are the same ones Remittances uses (tested).
- Brings it in line with Remittances: a rebate set to £ 0.00 leaves a £ 0.00 line on the funder invoice (CH, 9 Nov 2026: never a missing one), the re-billed line gets the fee's own date back when Halaxy shifts it, and a fee Halaxy copied a day or two out is still found.
- Changing a fee's amount together with its rebate on the patient invoice still works (core: UPC.rebate.plan takes the other changes).

### 0.2.0 (7 Nov 2026, beta)
- Its confirmation and progress use Halaxy's pop-up, shown above the fee edit pop-up. Amounts as £ 40.00. Now uses the core library.

## HTML source for emails

### 0.4 (7 Nov 2026, beta)
- Halaxy buttons and text box in the HTML panel.
