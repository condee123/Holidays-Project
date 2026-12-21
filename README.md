# Version 54: test data for weeks 37 and 38
* **New page "Test data"** (Admin Tools > Test data, `test-data.html`). One button adds ten made-up "Test ..." people (5-day, Team 1, Team 2, office, design and two with extra permissions) with timesheets, clock cards, holiday requests, tool requests and planner rows for weeks 37 and 38. A second button (type REMOVE) deletes all of it again. Test people have no login and are left off the sign-in list.
* Week 37 is fully approved; week 38 has submitted, draft and missing timesheets, entered clock cards, one missing clock card and a timesheet that is 2 hours short, so Check hours, Approve and the exports all have something to show.
* **`firestore.rules` changed**: admins may create holiday requests, calendar entries and tool requests marked `testData`. Publish the new rules in the Firebase console before pressing Load.
* The user guides (Word documents) are delivered separately and are not part of the site.
* Files: `test-data.html` (new), `assets/testdata.js` (new), `assets/app.js`, `admin-tools.html`, `firestore.rules`, `README.md`; every other `.html` only has the `?v=54` number.

# Version 53: fewer Firestore reads
* **On-call / holiday banners** are reused for 3 minutes when you move between pages, and approvers' banners refresh every 10 minutes (was 2) and only while the tab is on screen.
* **Weekly Planner** no longer re-reads the whole week every 90 seconds. It now listens for changes to the week's rows, which costs nothing while nothing changes, and does a full refresh only when the tab comes back after 15 minutes. Holidays on the planner update when you change week, reload, or return to the tab after 15 minutes.
* **View as** list (admins) is remembered for 30 minutes instead of being read on every page. The **sign-in name list** is refreshed at most once a day per browser (Employees > Refresh sign-in name list still does it on demand).
* **Office TV calendar** refreshes every 30 minutes (was 5), only between 06:00 and 20:00 and only while visible.
* **Timesheet banner** remembers a submitted week for the browser session and only looks at this week from Friday. The home page timesheet tile reads only submitted timesheets.
* Files: `assets/app.js`, `assets/oncall.js`, `assets/planner.js`, `assets/timesheet.js`, `assets/tsdue.js`, `README.md`; every other `.html` only has the `?v=53` stamp. No `firestore.rules` change.

# Version 52: Approve clock cards page, Check hours stays inside Clock Cards
* **New page "Approve clock cards"** (Clock Cards menu), like Review timesheets. Pick a week and see everyone's clock card: status (Not entered, Draft, Waiting for approval, Approved), hours at 1x / 1.5x / 2x (a hand-changed figure is shown and flagged), and any warnings. **Open** (or **Enter** if there is no card yet) goes to the card on the Clock cards page for that person and week. Approvers can **Approve** one card, **Approve ticked**, or **Approve all waiting**. A card with warnings is never approved in bulk: open it, check it and approve it there. Anyone who can enter clock cards can view the page; only approvers see the approve buttons.
* **Check hours inside Clock Cards.** The Clock Cards menu now has its own **Check hours** page (`clock-check.html`) with the same results as the Timesheet Log one, so you stay in the Clock Cards project. The Timesheet Log keeps its own link. Same permission as before.
* The Clock cards page now opens the right person and week when reached from a link (`?emp=...&week=...`).
* Files: `clock-approve.html`, `clock-check.html`, `assets/clockapprove.js` (new), `assets/hourscheck.js`, `assets/clock.js`, `assets/app.js`, `README.md`; every other `.html` only has the `?v=52` stamp. No `firestore.rules` change.

# Version 51: planner Name column fits the full name
* The **Name** column on the Weekly Planner now widens to fit the longest name plus its team tag, and the tag and on-call asterisk always stay together at the end of the name, so the asterisk can no longer be cut off. On phones the column stays narrow and long names wrap onto a second line instead.
* Files: `assets/planner.js`, `assets/style.css`, `assets/app.js`, `README.md`; every other `.html` only has the `?v=51` stamp. No `firestore.rules` change.

# Version 50: Export for Sage Payroll (Clock Cards)
* **New page "Export for Sage"** in the Clock Cards menu. One line per employee with **Employee, 1x Hours, 1.5x Hours, 2x Hours**, added up from the **approved** clock cards for the dates chosen (it starts on last week). If the hours on a clock card were changed by hand, the changed figure is used. Choose Everyone, Weekly paid or Monthly paid, and CSV or tab separated. Clock cards not approved yet are left out and listed above the table, so nothing is missed silently. The table shows exactly what the file will contain.
* **Who can use it:** administrators, anyone who can approve clock cards, and anyone ticked on the new **Export for Sage** column on the Permissions page (tick Jacoline). Someone with only that tick gets the Clock Cards tile on the home page.
* **Needs the new `firestore.rules` published** (people with the Export for Sage tick can read clock cards).
* Files: `clock-export.html` and `assets/clockexport.js` (new), `assets/app.js`, `assets/permissions.js`, `assets/timesheet.js`, `admin-permissions.html`, `firestore.rules`, `README.md`; every other `.html` only has the `?v=50` stamp.

# Version 49: Export to FileMaker page with rates, planner shutdown / bank holidays / team tags, Edit timesheets checkbox
* **New page "Export to FileMaker"** (Timesheet Log menu). The Export for FileMaker card has been removed from Review timesheets. The page has **1x, 1.5x and 2x rate** boxes at the top: type the 1x rate and the 1.5x and 2x rates fill in (1.5 and 2 times), and can be typed over. The rates are remembered in that browser. Below is a table in the exact layout of the file: Employee, Job Number, Date, Single Time Hours, Time & Half Hours, Double Time Hours, and the three rates repeated on every line (FileMaker does not keep them). Only weeks marked ready on Hours split are included. The **Export to FileMaker** button is at the bottom and needs the 1x rate. The Export test page has the same rate boxes and columns.
* **Menu order:** "Who fills in timesheets" is now the last tab of the Timesheet Log.
* **Weekly Planner** now shows **company shutdown** (grey) and **bank holidays** (purple) for everyone: a coloured tag under the date, and the cells say Shutdown or Bank Holiday. Holidays and off-shift days still show as before. Shutdown dates come from the Employees page.
* **Team tags** next to each name on the planner: **T1** (Team 1), **T2** (Team 2) and **5D** (5-day week). Other teams have no tag. The key under the planner explains them.
* **Permissions:** the two timesheet columns are now one **Edit timesheets** checkbox for everyone. Ticking it for a non-administrator gives them Review timesheets with editing and approving (the old "Timesheet reviewer"), without full admin rights. For administrators it still decides whether they can edit while reviewing.
* Files: `filemaker-export.html` (new), `timesheet-admin.html`, `timesheet-export-test.html`, `assets/tsexport.js`, `assets/app.js`, `assets/planner.js`, `assets/permissions.js`, `assets/style.css`, `planner.html`, `admin-permissions.html`, `README.md`; every other `.html` only has the `?v=49` stamp. No `firestore.rules` change.

# Version 48: one Permissions table
* **Admin Tools > Permissions** is now a single table: one row per person, one column per permission (Administrator, Edit timesheets, Timesheet reviewer, Tool request manager, Enter clock cards, Approve clock cards, Approve holidays, Hours split, Check hours). Tick or untick a box and it saves straight away; a line of text above the table confirms it.
* Rows are divided by lines, and the column headings stay at the top of the screen while you scroll down. On a phone the table scrolls sideways inside its box.
* Administrators show every permission ticked and locked. Only **Administrator** (not your own row, and never the last one) and **Edit timesheets** (administrators only, at least one must keep it) can be changed on an administrator.
* The old separate lists, including the "Give permission" drop-down for timesheet reviewers, are gone: tick **Timesheet reviewer** instead. A key under the table explains each permission.
* Files: `admin-permissions.html`, `assets/permissions.js`, `assets/style.css`, `assets/app.js`, `README.md`; every other `.html` only has the `?v=48` stamp. No `firestore.rules` change.

# Version 47: timesheet reminder banner, Check hours page, permissions, change names
* **Timesheet reminder banner** (everyone who fills in a timesheet). From **Friday** a banner on every page says this week's timesheet is due, with a button to open it. It stays until the timesheet is submitted (submitted, in review and approved all count). All timesheets are due by **12:00 on Tuesday**: on Monday and Tuesday morning last week's timesheet is still shown as due, and after that as overdue until it is submitted. Not shown to display users, or while an administrator is viewing as someone else. New file `assets/tsdue.js`.
* **New page "Check hours"** (Timesheet Log and Clock Cards menus). For the chosen week it adds up each person's clock card and timesheet hours and shows OK, or what is missing or extra, with the days that differ. Differences up to 15 minutes are ignored; both sides are the times as written (no lunch taken off). View only. New files `hours-check.html` and `assets/hourscheck.js`.
* **Two new permissions** on **Permissions**: **Hours split** (use the Hours split page without being an administrator) and **Check hours** (open the Check hours page). Administrators always can. Tick Rachael for both and Jacoline for Check hours. Anyone ticked also gets the Timesheet Log tile on the home page.
* **Change a person's name** on **Employees**: "Change name" under each name. The name and initials change on the employee record and are copied to holidays, calendar entries, timesheets, clock cards, hours splits, tool requests, on-call cover and the on-call rota. Sign-in is not affected: the old name's sign-in address is kept for them.
* **Needs the new `firestore.rules` published** (Hours split and Check hours permissions; timesheet reviewers can read and mark hours splits exported). Includes the v44 and v46 rules if not yet published.
* Files: `assets/app.js`, `assets/permissions.js`, `assets/hourssplit.js`, `assets/timesheet.js`, `assets/style.css`, `assets/tsdue.js`, `assets/hourscheck.js`, `hours-check.html`, `admin-permissions.html`, `employees.html`, `firestore.rules`, `README.md`; every other `.html` only has the `?v=47` stamp and the tsdue script.

# Version 46: Hours split page (1x, 1.5x, 2x) before the FileMaker export
* **New admin-only page "Hours split"** (Timesheet Log menu). For the chosen week it lists every approved timesheet, with each job's hours split into **1x, 1.5x and 2x**. The rules suggest the split; change any box and the row is highlighted. The three boxes must add up to the job's hours. **Mark ready for export** per person, or **Mark every week ready**. "Apply the rules again" puts the suggestions back.
* **Rules used:** inside the team's standard hours (from Teams and hours) = 1x; outside standard hours before midnight = 1.5x; time after midnight on a shift that runs over midnight = 2x; Saturday = 1.5x; Sunday = 2x; bank holiday = 2x; a day a rota team (Team 1/2) is off has no standard hours so it is 1.5x. To change a rule, edit `hsSuggest` in `assets/hourssplit.js`.
* **Call outs** are flagged and counted (£100 each) on the Hours split page. They are not exported until we know how FileMaker holds them.
* **Export for FileMaker** now takes the hours from the Hours split page: only weeks marked ready are exported, and the file's Single, Time & Half and Double columns are filled from the boxes. New tick box "Mark the weeks in this file as exported" (on by default); exported weeks show as Exported and can be reopened. The Export test page is unchanged.
* **Needs the new `firestore.rules` published** (new `hoursSplit` collection, admins only).
* New file `assets/hourssplit.js` and new page `hours-split.html`.

# Version 45: Export for FileMaker, and an export test page
* **Export for FileMaker** card on **Review timesheets**: choose the dates, file type (CSV or tab separated) and whether to include only approved jobs, then download. It exports only the fields the FileMaker "Time Log" table needs: Employee, Job Number, Date (dd/mm/yyyy), Single Time Hours, Time & Half Hours, Double Time Hours. FileMaker calculates the rest.
* **The split into single / time & half / double is not decided yet.** For now each job's hours (Finish minus Start, past midnight counted) go in Single Time Hours and the other two are blank. When the rules are agreed only the `tsxSplit` function in `assets/tsexport.js` needs changing.
* Workshop lines and lines with no job number or no start/finish time are left out and listed under the button.
* **Export test** page (new link in the Timesheet Log menu, also linked from the card): type the six columns directly, or press "Fill with example data", see exactly what the file would contain and download it. Nothing is saved.
* New file `assets/tsexport.js` (loaded only on the two pages above) and the new page `timesheet-export-test.html`. No changes to `firestore.rules`.

# Version 44: on-call rota, cover and swaps, holiday approvers
* **On-call rota.** One person is on call each week, from 7am Monday to 7am the next Monday, taking turns in order: Mark Conroy, Tom Sewell, Luke Barnes, Jordan Webster, Nathan Shaw, Harvey Brambani, then round again, from the week commencing Mon 4 Jan 2027. Set up and reordered on **Admin Tools > On-call rota** (press Save once to start using it).
* **Shown everywhere.** Every day on the Company calendar and the office TV calendar has an "On call" tag (initials at weekends). The Weekly Planner puts a `*` next to the name of whoever is on call that week.
* **Booking a holiday in your own on-call week.** A warning appears on My holidays, and you must say who will cover. If you book the full on-call week you can also offer a swap (you take one of their on-call weeks in return).
* **Cover has to be accepted.** The person asked sees a banner at the top of every page with Accept / Decline. If they decline, the person booking sees a banner and can ask someone else. The holiday cannot be approved until the cover is accepted.
* **Approvers.** Administrators and anyone ticked on the new **Permissions > Holiday approvals** card see a banner on every page listing holiday requests that clash with an on-call week. In the Approvals queue each request shows the cover state, **Assign** to choose a different person, and **Approve anyway** to override. People asked by an administrator get an "OK" banner. Rejecting a holiday removes its cover requests.
* **Needs the new firestore.rules published** (new `onCallCover` collection and the holiday approver permission).
* New file `assets/oncall.js` (loaded on every page); colours at the end of `assets/style.css`.

# Version 43: "Assume standard hours for the rest of the month"
* Monthly hours page (office staff): new switch "Assume standard hours for the rest of the month". When on, every day after the last clocked day is counted as a normal working day, so "Hours still owed" shows only what you are really down (for example a short Thursday) and not days that have not happened or been entered yet. A line under the tiles says from which date standard hours are assumed.
* Weeks with no clock card are still left out of "owed", as before. The switch setting is remembered in that browser. Off gives the same figures as before.
* Files: `assets/clock.js`, `clock-month.html`, `README.md`; every other `.html` only has the `?v=43` stamp. No firestore.rules change.

# Version 42: month chooser on the display calendar
* The display-only calendar (the "Calendar" login) now has "Start from" month and year drop-downs and a "This month" button next to "Months to show". Picking a month shows that many months from it; "This month" goes back to following today's date.
* The chosen start is not saved: when the screen is reloaded it returns to the current month, so a TV left on a past month corrects itself.
* Files: `assets/app.js`, `assets/style.css`, `calendar.html`, `README.md`; every other `.html` only has the `?v=42` stamp. No firestore.rules change.

# Version 41: light / dark mode
* New sun / moon switch in the top bar of every page (just left of Log out; top right on the sign-in page). The choice is remembered in that browser. First visit follows the device's light or dark setting.
* Light mode is the "Clean paper" design: pale blue-grey page, white cards, navy text, the same company blue for buttons. Team, leave and status colours are darkened slightly so they stay readable on white.
* New file `assets/theme.js` (loaded in the `<head>` of every page so there is no dark flash). The light colours are a block at the end of `assets/style.css`.
* Includes Version 40 (month chooser on the company calendar). No firestore.rules change.

# Version 40: month picker on the company calendar
* Company calendar: a "Go to month" month drop-down, a year drop-down and a "This month" button, alongside the existing previous / next arrows. They stay in step with the month on show.
* Files: `assets/app.js`, `assets/style.css`, `calendar.html`, `README.md`; every other `.html` only has the `?v=40` stamp. No firestore.rules change.

# Version 39: balanced employees table
* Employees table: the Name, Team and Start date columns are now a fixed, narrower width, so the number columns (Allowance to Remove) get the spare room instead of the left side being very spaced out and the right cramped.
* Files: `assets/style.css`, `employees.html`, `assets/app.js`, `README.md`; every other `.html` only has the `?v=39` stamp. No firestore.rules change.

# Version 38: switch for clock card scanning
* **Admin Tools > Clock card scanning:** a tick box. While it is off (the default) only administrators see the "Scan a clock card" section on the Clock Cards page, with a note that it is admins-only. Ticking it lets everyone with clock card access use it. Saved straight away in `settings/timesheet.scanEnabled`.
* No `firestore.rules` change (settings are already readable by staff and writable by admins).
* Files: `assets/clock.js`, `assets/app.js`, `clock-cards.html`, `admin-tools.html`, `README.md`; every other `.html` only has the `?v=38` stamp.

# Version 37: lunch and double-time rules
* **Sunday lunch:** only deducted when more than 6.5 hours are worked that day.
* **Shift outside normal hours:** no lunch is deducted when every In/Out pair of the day lies wholly outside the team's normal hours for that weekday (for example 18:00 to 22:00, or 22:00 to 03:00). A shift that overlaps the normal hours keeps its lunch. Days with no normal hours (Saturday) keep the usual lunch rule.
* **Double time:** 2x until 07:00 now also applies to a shift that *starts* after midnight (first clock-in before 04:00), not only one that runs past midnight. A normal 06:40 start is still 1x.
* Files: `assets/clock.js`, `assets/app.js`, `README.md`; every `.html` only has the `?v=37` stamp. No firestore.rules change.

# Version 36: Team 1 / Team 2 rest days over the shutdown and bank holidays
* On the clock cards, a Team 1 or Team 2 person's rota day off (Monday or Friday) is now a **Rest day** even when it falls in the Christmas shutdown or on a bank holiday, so they are paid their standard 40 hours, not 50. Previously the rota only held 2027, so for December 2026 the day off was unknown and every day showed as a paid day off.
* Dates with no rota entry are worked out from the same fortnightly pattern as the 2027 rota (week of 4 Jan 2027: Team 2 off Monday, Team 1 off Friday; swapping each week), going backwards in time. For Christmas 2026: Team 2 is off Mon 21 Dec and Mon 28 Dec is Team 1's; Team 1 is off Fri 25 Dec and Team 2 Fri 1 Jan.
* Files: `assets/clock.js`, `assets/app.js`, `README.md`; every `.html` only has the `?v=36` stamp. No firestore.rules change.

# Version 35: fix for saving clock cards
* **Bug fixed:** saving a clock card failed with "Nested arrays are not supported" because each day's In/Out pairs were stored as an array inside an array, which Firestore does not allow. Pairs are now stored as small maps ({i, o}); the page and the monthly hours still read them the same way, and cards saved in the old form are read too.
* Files: `assets/clock.js`, `assets/app.js`, `README.md`; every `.html` only has the `?v=35` stamp. No firestore.rules change.

# Version 34: scanner sanity rules and readable highlights
* **Clock-in rule:** the first time on a day must be within 2 hours of that person's usual start for that weekday (from their team's hours). If not, the box is read again up to three times with different settings. The first re-read that fits is used. If none fits, the reading that came up most often is kept (so if the re-checks give the same time, that is the result) and it is marked as doubtful.
* **Clock-out rule:** a clock-out must be at least an hour after the clock-in on the same day (this catches 16:00 read as 06:00); it gets the same re-check.
* **Doubtful times** are now white bold text on a dark gold background with a gold border, readable on a phone (they were pale amber on the dark theme).
* Files: `assets/cardscan.js`, `assets/clock.js`, `assets/style.css`, `assets/app.js`, `clock-cards.html`, `README.md`; every other `.html` only has the `?v=34` stamp. No firestore.rules change.

# Version 33: clock cards, tax weeks and scanning
* **Holiday days flow in:** approved holidays, bank holidays, shutdown and rest days fill the Day type automatically. Days booked (or cancelled) after a card was saved also update, as long as the day has no times typed and the card is not approved. A pending holiday request shows as a note on that day.
* **Day type defaults to the team's pattern:** days the team does not work (for example Saturday and Sunday for the 5-day week, or a part-time team's day off) default to Rest day. Typing a time on one switches it to Worked. It can always be changed.
* **Week drop-down with the tax week:** "Week 37 · Mon 7 Dec – Sun 13 Dec 2026". It uses the same week 1 start as the timesheets.
* **Admin Tools > Tax year start:** choose a tax year and the Monday that week 1 starts on (blank = the week containing 1 April). Stored in `settings/timesheet.week1`, so clock cards and timesheets agree.
* **Tab order:** Tab and Shift+Tab move straight along the In and Out boxes, day after day.
* **Scan a clock card (phone camera):** choose the person and week, press Scan or photograph a card. The photo is cropped, the grid lines are removed and each In/Out box is read in the browser (reading engine tesseract.js, downloaded from the jsDelivr CDN the first time, about 10 MB). Times found are filled in, doubtful ones are shaded amber, and the photo stays on screen for checking. Nothing is saved until a person presses Save. Accuracy on the five sample cards was low (see below), so treat it as a typing aid and check every time.
* No `firestore.rules` change.
* Files: new `assets/cardscan.js`; changed `assets/clock.js`, `assets/app.js`, `assets/style.css`, `clock-cards.html`, `admin-tools.html`, `README.md`; every other `.html` only has the `?v=33` stamp.

# Version 32: Clock Cards project
* **New project "Clock Cards"** (home tile 05; Admin Tools is now tile 06). Pages: `clock-cards.html` (enter and approve), `clock-month.html` (monthly hours for office staff), `admin-teams.html` (team hours), engine and pages in `assets/clock.js`.
* **Entering a card:** choose the person and week, type the times (`0702`, no colon; the cursor moves on). A tick box for No dinner and a "extra clock-outs" tick that shows In 2/Out 2/In 3/Out 3. Paid-days-off are filled in from the Holiday Tracker (approved holidays, bank holidays, shutdown, Team 1/2 rest days) and can be changed.
* **Rules:** clock-in rounds up, clock-out rounds down to 15 minutes. 30 min lunch off unless No dinner. 1x until the team's weekly standard hours are done (paid days off and Saturday count), then 1.5x. Sunday and the hours after midnight (until 7am) are 2x. Office Staff and Design Team have no overtime rate; Design Team extra hours show an approval box and are only paid at 1x if approved.
* **Overrides:** approvers can type over the 1x / 1.5x / 2x hours. Changes are logged in red and a warning shows if the override total is more than the calculated total.
* **Two nominations** on the Permissions page: who enters clock cards, and who approves them (administrators can do both).
* **Teams:** new teams Office Staff and Design Team (all five-day teams use the 5-day holiday allowance). Admin Tools > Teams and hours holds each team's days, hours, weekly or monthly pay and overtime on/off, and can add a new team (for example a 25-hour part-time team).
* **Office staff** see "Monthly hours" (worked, target, hours still owed) on their own account.
* **firestore.rules changed:** publish them (new `clockCards` rules, clockEntry / clockApprove permissions, employees readable by clock staff).
* Files: new `clock-cards.html`, `clock-month.html`, `admin-teams.html`, `assets/clock.js`; changed `admin-permissions.html`, `assets/app.js`, `assets/timesheet.js`, `assets/permissions.js`, `assets/style.css`, `firestore.rules`, `README.md`; every other `.html` only has the `?v=32` stamp.

# Version 31: totals on the phone
* On a phone, the "Total still to pay" and "Taken from your wages each week" lines under My requests now fit the screen (label on the left, amount on the right) instead of being cut off.
* Files: `assets/style.css`, `assets/app.js` (version number), `README.md`; every `.html` only has the `?v=31` stamp. No firestore.rules change.

# Version 30: phone layout
* **Manage tool / workwear requests** on a phone: each request is now a tidy card (label above each box, full-width price, weeks and date boxes, the company-allowance box, big Save / Order / Decline buttons) instead of squeezed vertical text.
* Table cells that hold several things (names with links, boxes with notes) now stack label-over-content on phones in every table that turns into cards.
* The wide Employees editing table keeps the Name column in view while you scroll sideways.
* Every page was checked at phone width (390px): none scrolls sideways any more.
* Files: `assets/style.css`, `assets/app.js` (version number), `README.md`; every `.html` only has the `?v=30` stamp. No firestore.rules change.

# Version 29: Tool / Workwear requests
* The Tool Requests project is now **Tool / Workwear Requests**. A switch at the top of the page changes the form between **Tool request** (unchanged) and **Workwear request**.
* Workwear form: your name (filled in), Item of workwear, Size, Colour (optional), Website link, Cost with the VAT switch, and Weeks to pay back over.
* **Workwear allowance:** on the Manage page an administrator (or tool request manager) enters how much the company pays for each workwear item (without VAT). The weekly payback and amount left to pay use the price **minus** the allowance. Once the request is ordered, the employee sees: "Workwear allowance: the company is paying £X towards this item, so you only pay back £Y."
* Tools are not affected. Existing requests have no type and behave as tools.
* **firestore.rules changed:** publish them in the Firebase console (new `kind`, `size`, `colour` fields on a request).
* Files: `tools.html`, `tools-admin.html`, `assets/tools.js`, `assets/app.js`, `assets/timesheet.js`, `assets/style.css`, `firestore.rules`, `README.md` (all other `.html` only have the `?v=29` stamp).

# Company Site: Holiday Tracker + Timesheet Log + Weekly Planner (Firebase edition)

Static site for GitHub Pages + Firebase Authentication + Cloud Firestore. All data comes from `Company_Holiday_Tracker.xlsx` via the one-time setup button on the sign-in page.

## Version 28: Admin Tools is its own project
* **New project "05 Admin Tools" on the home page, visible only to full administrators.** Its pages: **Admin Tools** (`admin-tools.html`: password resets, shutdown dates, bank holiday rules update, office TV login, Test login, rota summary, clear trial holiday data) and **Permissions** (`admin-permissions.html`).
* **Permissions** gathers everything that gives someone extra powers: who is an **Administrator** (moved from the Employees page), which administrators **can edit timesheets**, **timesheet reviewers** (non-admins allowed to edit timesheets; moved from "Who fills in timesheets"), and **tool request managers** (moved from the Tool Requests project, `tools-people.html` is gone).
* Nominated people (timesheet reviewers, tool request managers, planner editors) can still do their jobs, but cannot open Admin Tools or Permissions, so they cannot give anyone else permissions.
* "Who fills in timesheets" and the planner setup stay in their own projects.
* The Holiday Tracker menu no longer has Admin Tools, and the Employees table no longer has an Admin column.

## Version 27: far fewer database reads
* **The rota is now one document** (`settings/rotaAll`) instead of about 365 separate day documents read on every employee page load. It is built automatically the first time an administrator opens a page that needs the rota (open Admin Tools or Approvals once after uploading). **Admin Tools > Rebuild rota summary** refreshes it if the rota days are ever changed. Phones keep the rota and bank holidays for 12 hours.
* **Planner:** each week now reads only the leave around that week, not every leave entry since the start.
* **Approvals page:** reads this holiday year's requests, log and calendar entries, not the whole history.
* **Sign-in page:** the name list is kept for 2 minutes. If a sign-in fails it refreshes the list once and tries again (this matters straight after a password reset).
* No rules change; the existing `settings` rules already cover `settings/rotaAll`.

## Version 26: VAT switch on tool prices, weekly total
* **Tool request form:** a switch says whether the price you typed includes VAT (20%). With it on, the form shows the price without VAT and works out the weekly payback from that, e.g. £120 with VAT over 4 weeks = £100 without VAT = £25 a week. The same "typed with VAT" tick is on each price in Manage requests. Prices are always stored and paid back without VAT. The employee table notes when a price was typed with VAT.
* **Employee table totals:** under "Total still to pay" there is now always a line "Taken from your wages each week" with the combined weekly amount.
* **Publish `firestore.rules`** (two new fields are allowed on a request).

## Version 25: Tool Requests (new project)
* **New tile on the home page: Tool Requests** (`tools.html`, `tools-admin.html`, `tools-people.html`, `assets/tools.js`).
* **Employees** fill in Tool, Product code (optional), Website link, Cost without tax and Weeks (1 to 10). Their name is filled in automatically, and the weekly amount (cost divided by weeks) shows with an asterisk and the note about it being an estimate. The table below shows each request as Submitted, Ordered (weeks and money left, next payment date) or Paid; paid ones stay as a record. A submitted request can be withdrawn. Underneath, the total still to pay across all tools.
* **Admins** (and anyone ticked on **Who manages them**) see every request on **Manage requests**. They can change the price and weeks, then enter the purchase date (the warranty record) and first payment date and press **Mark as ordered**, or Decline. After that the weeks and money left update by themselves each week (payments fall on the first payment date and every 7 days after; the last payment absorbs any rounding). There is also an "Owed at the moment" table per employee.
* **Publish `firestore.rules`** (adds the `toolRequests` rules and the `toolAdmin` permission).

## Version 24: Bradford admin-only, leaver removal, trial data wipe
* **Bradford factor** (and the sick-day line) is gone from the employee's My holidays page. Admins still see Sick and Bradford on the Employees page.
* **Employees page:** the Department column (and the Department box in Add employee) is removed. Every row has a **Remove** button for leavers (not on your own row). It deletes the employee record, their sign-in and name-list entry, their holiday requests, holiday log, birthday record and calendar entries. Their timesheets and the timesheet change log are kept. The start date column is narrower, and all headings now sit at the bottom of the header row, next to the table.
* **Admin Tools > Clear trial holiday data:** type DELETE, press the button, confirm. It deletes every holiday request, holiday log entry, calendar entry and birthday record. Employees, allowances, timesheets and the planner stay. **Publish `firestore.rules` first**: it now lets admins delete holiday requests.

## Version 23: reliable loading on phones
* **Connection fix.** The site now uses Firestore's long-polling connection. Phones on mobile data (and some Wi-Fi) stall on the default streaming connection, which is the likely cause of the ~15 second waits and of the home page staying blank until a refresh.
* **Never a blank page.** A blue "Loading, please wait…" strip shows at the top of every page while it loads. After 8 seconds it says the connection looks slow and offers **Try again**. The first reads of your profile are retried automatically, and if a page still cannot load it shows a red message with **Try again** instead of staying empty.

## Version 22: faster loading on phones
* **My Holidays page:** the settings, rota and your requests are now fetched at the same time instead of one after another, and a "Loading your allowance…" tile shows straight away.
* **Company calendar:** the month draws first and the bank holiday list fills in afterwards. It only downloads leave that could touch the month on screen (not every booking ever made), and moving between months is lighter.
* **Saved on the device for 10 minutes:** company settings, the rota, the bank holiday list and the name list (they rarely change). Logging out, or an admin changing shutdown dates or the bank holiday rules, clears them straight away. Leave requests and the calendar's leave entries are always fetched live.
* **Sign-in check:** your profile and employee record are now requested together.

## Version 21: Admin Tools page, password resets without Blaze
* **Admin Tools page** (new `admin-tools.html`, "Admin Tools" in the admin menu). It now holds the tools that used to sit on the Employees page: Password resets, Company shutdown dates, Office TV calendar login, Test login and the one-off bank holiday rules update. The Employees page is just the employee table and Add employee.
* **Password resets need no paid plan and no Cloud Function.** On **Admin Tools > Password resets**, type a temporary password (or press "Make one up"), then press Reset password next to a request, or pick anyone in the list. Tell the person the temporary password. They sign in with it as usual (choose their name) and are asked to choose their own. How it works: the person gets a new hidden sign-in with that password, linked to their existing record, so all their holidays and timesheets stay attached. The old password stops working. The admin home page shows a notice when requests are waiting.
* **Publish `firestore.rules` again.** Without it the new sign-in will be refused. You can't reset your own login this way (use Change password) and an admin who forgets their own password needs another admin to reset them.

## Version 20: descriptions without a job number, calendar names and unpaid days, simpler review, password requests
* **Planner.** A description can now be added to a Site Name cell before a job number exists. It is kept for that cell and moves to the job automatically as soon as a job number is typed.
* **Calendar.** Hover (or tap) a person's initials to see their full name. Unpaid days (entitlement used up) show in orange. "T1 off" / "T2 off" is now a brighter tag on the same line as the date.
* **Timesheet review.** The list has no Approve button any more. **Save changes** now also sends the timesheet back to the employee (the separate "Send it back" button is gone). Admin changes stay red when the timesheet is opened again, without pressing Edit, until the employee changes that box themselves. Times are picked with an hour and a 15-minute drop-down. Every changed box has a red hover/tap tip saying who changed it, when, and what it was before; the log at the bottom is unchanged.

## Version 19: planner corners on the Site Name cell, clearer admin changes, easier approvals
* **Planner.** The description corner is now on the **Site Name** cell (it uses the job number in the same day's Job No box). Planner editors always see a corner on every Site Name cell: **grey** = no description yet, **blue** = has one. People with View access see the blue corner where a description exists. The Job No column is narrower (5-digit numbers) and the Site Name column gets the space.
* **Admin changes on the timesheet.** Under any box an admin changed, the employee's own timesheet now shows in red "Changed by an administrator: old → new", with a note at the top counting the changes. On the review page every changed box is tinted red (From and To are flagged separately).
* **Review buttons.** "Edit and complete this timesheet" is now **Edit**; **Save changes** replaces the old button (it saves the last box and returns to the list). Sending a timesheet back to the employee is still possible via a small "Send it back to them" button under the message line.
* **Approve without editing.** Each unapproved timesheet with hours has an **Approve** button on the list, and the Approve ticks and "Approve all jobs" now work on unsubmitted timesheets too (the employee is then locked out of it).

## Version 18: planner job descriptions
* A job number can now have a **description** (site contact, access, parts to take, up to 1000 characters). A job that has one shows a small blue **corner marker** on its Job No cell; click or tap it to read the description in a pop-up (on a phone it slides up from the bottom). Hovering also previews the start of it.
* **Who can write them:** admins and anyone with Edit access to the planner. When you type a job number, a faint corner appears on hover (always visible on touch screens); click it to add or edit the description, then Save or Remove. People with View access can only read them.
* The description belongs to the **job number** (not the cell): write it once and it shows on every day and every person on that job. It is stored in a new collection `plannerJobs`, keyed by the job number in capitals. `firestore.rules` changed: publish it.

## Version 17: edit any timesheet, and timesheet editors who are not admins
* **Admins can edit unfinished timesheets.** Open a timesheet the employee has not submitted (or not started at all: the list shows "Fill in") and press "Edit and complete this timesheet". That takes it over (the employee is locked out until you send it back), keeps what was there as the original, and everything the admin adds is shown in red and logged. Submitted timesheets still become editable as soon as they are opened. Approved ones need "Unlock to edit".
* **Timesheet editors.** At the bottom of "Who fills in timesheets": "Give someone permission to edit timesheets". Anyone you add (not an admin) gets "Review timesheets" on their Timesheet Log: they can fill in, edit and approve timesheets, but cannot see holidays, employees or the other admin pages, or change the drop-down lists. Remove them in the same box. `firestore.rules` changed: publish it.

## Version 16: timesheet review editing and live updates
* **Why edits were not reaching the admin:** when an employee changed a timesheet after submitting it, it silently went back to "draft", so the admin saw "Not submitted yet" and could not edit it, and the review list only loaded once. Now a change after submitting keeps the sheet **Submitted**, is saved straight away, and is flagged "Changed after submitting" on the review list.
* **Live updates.** The review list and an open review update the moment an employee saves or an admin edits; the employee's own page also locks and shows admin changes live once a review starts. No refresh needed.
* **Admin edit permission.** Under "Who fills in timesheets" there is a new "Who can edit timesheets" list. Ticked admins (everyone by default) can edit in review; unticked admins can still view and approve but not edit. At least one admin must stay ticked. `firestore.rules` now requires the permission to write the edit log.
* Opening a submitted timesheet for review still locks the employee and clears the "changed" flag.

## Version 15: Midnight Grid design and View as
* New dark "Midnight Grid" look across every page (company blue #104da2 as the accent), with a Space Grotesk / JetBrains Mono type pairing. The home page tiles now show live figures (days available, timesheet week and status, people on the planner).
* **Test login and View as.** On the Employees page, press "Create the Test login" (the first-time setup creates it too). Sign in as `Test`, password `000000`. Every admin (including Test) gets a "View as" drop-down in the top bar. Pick an employee and the whole site shows what that employee sees: their holidays, timesheet, planner access and navigation. A banner shows who you are viewing as, and "Back to my own view" returns you. While viewing as someone it is view only: nothing is saved, so testing cannot change real data. No `firestore.rules` change is needed.

## Version 14
* The footer on every page now reads "Version 14 · Created by Connor Dennison" (set in `assets/app.js`; kept in every future version).

## Version 13
* **Over midnight:** if To is earlier than From (e.g. 18:00 to 02:00) the job stops at 00:00 and a copy (job number, customer, Workshop, assigned by, call out, no dinner) is added on the next day from 00:00 to the finish time. A Sunday night job goes into next week's timesheet. Admins cannot save a To before From.
* **Holidays beyond entitlement:** employees can book more than they have. Entitlement is used in date order, so the earliest holidays are paid. A warning appears while choosing dates (and a confirmation on sending) when days will be unpaid, or when the new dates use entitlement before a later holiday and make that one unpaid. "My requests" and the admin approval queue show the unpaid days, and the employee page has an Unpaid days box.
* **Total days used** now says it is holidays + company shutdown + bank holidays.
* **Phones:** date boxes stay inside the screen; the Weekly Planner scrolls sideways with the names fixed at the left.

## Version 12: timesheet and phone update
* **Holidays on the timesheet:** approved holidays show on the day they are booked (green label); requests still waiting for approval show as "awaiting approval". A week that is only holiday can be submitted.
* **Workshop:** each job row has a Workshop tick. It needs no job number or customer.
* **Admin editing:** an admin can edit any box of a timesheet that is In review (opening a submitted timesheet starts the review). Approved timesheets are locked until "Unlock to edit". Every change is saved straight away.
* **Red changes and the log:** boxes changed by an admin are red, with "was: ..." underneath. Each change is written to the `timesheetLog` collection (who, when, old value, new value). The employee sees the same red boxes, the change log, and a "Show my original timesheet" button. The original is the copy stored when the admin first edited; "Send back to employee" clears it, and keeps a full copy inside its log entry.
* **Phones:** timesheet entry is one card per day with hour and minute drop-downs; the holiday pages, home and lists stack into cards on small screens. Publish the new `firestore.rules` (adds `timesheetLog`).

## Weekly Planner (version 11)
Replaces the Excel "Weekly Work Planner". `home.html` shows a third tile.

| File | Purpose |
|---|---|
| `planner.html` | The planner, one week at a time (arrows or "Go to week of"). People with **View and edit** type straight into the cells and it saves as they type; **View** is read-only |
| `planner-people.html` | Admin: choose who is a row on the planner and their order; set each person to No access / View / View and edit; import the weeks from the Excel file |
| `assets/planner.js` | All planner logic |
| `assets/planner-seed.js` | The Excel data, only loaded when you press **Import planner weeks** |

* Excel formatting is copied: a row turns red when Monday to Friday Site Name are all filled in; Off Shift = red with white text; College = amber; Holiday = green (not case sensitive).
* Holidays from the Holiday Tracker show automatically: approved = green, waiting for approval = hatched, team rest days = Off Shift. A job typed on an approved holiday gets a purple outline.
* Timesheet link: on the timesheet each job row has an optional **From planner...** drop-down that fills Job No. and Customer from the planner for that day. Nothing is filled in unless the person chooses it, and times are still typed in by hand. It works for anyone on the timesheet list, even without planner access.
* Admins always have full access. Publish the new `firestore.rules` for the planner to work.
* First time: Planner setup > Import planner weeks, then set access per person.

## Timesheet Log
Sign in on `index.html`, then `home.html` offers **Holiday Tracker** or **Timesheet Log**. Both use the same logins.

| File | Purpose |
|---|---|
| `home.html` | Project chooser. Timesheet Log is greyed out for anyone not on the timesheet list; admins always see everything |
| `timesheet.html` | Employee weekly timesheet (Mon-Sun), saved automatically as they type, then Save & submit |
| `timesheet-admin.html` | Admin: status of everyone expected to fill in a timesheet, review and approve each job, edit the Assigned by / Van reg drop-downs, week 1 date |
| `timesheet-people.html` | Admin: tick who is expected to fill in timesheets (this also controls who can open the project) |
| `assets/timesheet.js` | All Timesheet Log logic (needs `assets/app.js` too) |

- **Week numbers** follow the tax year: week 1 is the Monday-to-Sunday week containing 1 April. An admin can change the week 1 date on the review page.
- **Statuses**: Not completed (nothing entered), Partially complete (saved draft), Filled in (submitted), In review (admin opened it, not every job ticked) and Approved (every job ticked).
- **Hours** = To minus From, shown as decimals (15 min = 0.25, 30 = 0.5, 45 = 0.75). A job that runs past midnight counts as the next day.
- **Locking**: employees can edit while a timesheet is a draft or submitted. Once an admin opens it for review it is locked. "Send back to employee" unlocks it.
- New Firestore collection `timesheets` (`{uid}_{weekStart}`), new `settings/timesheet` document, and a `timesheetRequired` flag on each employee. Republish `firestore.rules`.

## Files
| File | Purpose |
|---|---|
| `index.html` | Sign-in (name dropdown) + one-time setup button |
| `change-password.html` | First-login password change |
| `employee.html` | My allowance, request leave, my requests, recorded leave |
| `calendar.html` | Shared calendar with the 4-day-week rota, bank holidays, shutdown, leave |
| `admin.html` | Approval queue with a who-is-off calendar and a list of clashes for each request |
| `employees.html` | Editable employee table (saved back to Firestore), Christmas shutdown dates, add employee, make admin |
| `holiday-log.html` | Quick-entry log (annual leave, sick, public holiday, unpaid, other) |
| `assets/seed-data.js` | Employees, rota, bank holidays and settings extracted from the workbook |
| `firestore.rules` | Security rules (publish these **before** running setup) |

## Setup (in this order)
1. Firebase console → **Authentication → Sign-in method**: enable **Email/Password**.
2. **Firestore Database**: create it, then **Rules** → paste `firestore.rules` → **Publish**.
3. **Authentication → Settings → Authorized domains**: add `<your-username>.github.io`.
4. Upload this folder to GitHub and enable Pages.
5. Open the site, expand **First-time setup**, click **Create database & users**. Run it straight away, before sharing the link: the first person to run it becomes the admin.
6. Sign in as `Admin` / `000000`, choose a new password, then delete the `<details class="setup">` block from `index.html`.

Everyone else signs in with their full name and `000000`, and is made to pick a new password (10+ characters) first.

## Firestore collections created by setup
| Collection | Contents |
|---|---|
| `profiles/{uid}` | displayName, role, mustChangePassword |
| `employees/{uid}` | displayName, initials, department, team, startDate, allowanceDays, carryoverDays, accrualDays, longServiceDays |
| `rotaDays/{yyyy-mm-dd}` | 365 days of 2027: team1Off, team2Off, bankHoliday, label, team1Accrued, team2Accrued, companyShutdown |
| `bankHolidays/{yyyy-mm-dd}` | The 8 bank holidays |
| `settings/company` | Holiday year, allowances, accrual per team, rotation start, shutdown dates, leave types |
| `holidayLog/{id}` | Admin-entered leave and sickness (the workbook's Holiday Log) |
| `birthdayUse/{uid_year}` | One document per employee per holiday year once the birthday day is used (stops a second use; deleted if the request is rejected) |
| `loginDirectory/{uid}` | Display names only, publicly readable, feeds the sign-in dropdown (kept in sync when an admin opens the Employees page) |
| `holidayRequests/{id}` | Requests from the site (created when someone submits one) |
| `calendarEntries/{requestId}` | Initials + dates only, for the shared calendar |

## How the workbook rules are applied
- **Entitlement** = annual allowance (28) + carryover + long service. There is no bank holiday accrual (no day in lieu when a bank holiday falls on a rest day).
- **Total days used** = holidays booked (Annual Leave log entries + approved requests, excluding a birthday day) + company shutdown days + bank holidays. A bank holiday only counts for someone if it falls on a day they normally work, so 5-day staff lose all of them and 4-day staff only those on their working days.
- **Working days** for a request skip weekends, bank holidays, the Christmas shutdown and the person's own rest day (Team 1 / Team 2 from the rota).
- **Bradford Factor** = S² × D from Sick Leave log entries, using the workbook's amber/orange/red bands (45 / 100 / 900).
- **Initials** are two letters, extended where two people would clash (Daniel Watt `DWa`, Darren Wilkinson `DWi`, Madison Coyle `MCoy`, Mark Conroy `MCon`).

## Files that must exist in the repository (exact names, all in the same folder)
`index.html`, `change-password.html`, `employee.html`, `calendar.html`, `admin.html`, `employees.html`, `holiday-log.html`, and an `assets/` folder containing `app.js`, `config.js`, `seed-data.js`, `style.css`.
Each page checks it has the right content and shows a red banner if, for example, `holiday-log.html` contains the employees page.

After uploading, hard-refresh (Ctrl+F5, or clear the site's cache) so the browser does not keep old copies of `app.js`.

## Christmas shutdown and birthday day
- **Shutdown**: an admin enters two date ranges on the Employees page (2026–2027 and 2027–2028). Working days inside them that fall in the holiday year come off every employee's allowance, except weekends, bank holidays and the team's own rest day. Employees cannot book leave on shutdown days.
- **Birthday day**: a checkbox on the booking form, once per holiday year. One of the requested days is covered by it, so one day less comes off the allowance. It is greyed out once used and freed again if the request is rejected.

## Office TV login
On the Employees page an admin presses **Create the Calendar login**. This makes a read-only sign-in called `Calendar` (password 000000, role `display`, no forced password change). It can only open the calendar page, which shows 1, 2, 3, 4, 6 or 12 months from the current month, remembers the choice in that browser and refreshes itself every 5 minutes. No rules change is needed.

## Notes
- The sign-in dropdown lists names from `loginDirectory`, which anyone with the site address can read. It contains names only. If the list is empty or cannot load, the page falls back to typing a name or email.
- Name-based logins use a made-up email (`connor.dennison@holiday.company.invalid`), which cannot receive reset emails. Give anyone likely to forget their password a real login email on the Employees page.
- Balance checks run in the browser, not on the server.
- Requests are limited to the holiday year in `settings/company` (2027). Edit that document in the Firestore console to roll over.
- Setup is safe to re-run: existing employees are skipped.

## Bank holiday rules update
Existing sites run the one-off **Apply the new bank holiday rules** button on the Employees page (it appears until used). It adds the 8 pre-deducted bank holidays back into each annual allowance and clears bank holiday accrual. Everyone keeps the same days left, because the bank holidays are now deducted in the Bank holidays column instead. Fresh installs already use the new rules.
