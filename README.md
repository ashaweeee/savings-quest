# Savings Quest

A single-page savings tracker that makes saving feel like a game. It replaces a spreadsheet with one page where you enter every account's month-end balance and each paycheck, and it shows progress toward a yearly savings goal.

No server, no sign-up, no accounts. Use the live app at **https://ashaweeee.github.io/savings-quest/** or open `index.html` in a browser. Your numbers are saved only in your own browser (localStorage) and are never sent anywhere, so everyone who opens the same link gets their own private tracker.

## Features

- **Goal progress ring**: progress toward a yearly growth goal in total worth (Gross Worth), measured from the previous December's balance.
- **Projection**: whether you are on pace to hit the goal and when.
- **Monthly breakdown**: month-by-month change, take-home pay, and where the year's gain came from (you added, work added, interest and market, stocks and bonds).
- **Where my money is**: every account grouped into Cash & CDs, Retirement, and Stocks & bonds. Every account, including multiple CDs, is listed separately by default. Under **Goal and accounts**, giving two or more accounts the same optional **Dashboard group** name shows them as one combined row here, while they stay separate everywhere else.
- **Month-end check-in**: a step-by-step walkthrough to enter each account's balance, with "I added", "Work added", and "Moved" boxes.
- **Badges, streaks, and confetti** for check-ins, growth streaks, and goal milestones.
- **Spreadsheet import**: load an Excel or CSV savings sheet and fill in accounts, history, and charts automatically.
- **Backups**: "Save backup" downloads a JSON copy, "Load backup" restores one, and "Add history" merges contribution history from a file.

## Try it with demo data

On a first visit the page shows **made-up demo data** with fictional accounts and balances, marked by a "Demo data" banner.

- **Start fresh** clears the demo data so you can add your own accounts, balances, and yearly goal.
- **Load demo data** brings the demo back at any time.
- **Save backup** exports your data as a JSON file, and **Load backup** imports it again, for example when switching devices or browsers.

The same demo data is in `sample/demo-backup.json`.

Demo accounts (all fictional): Maple Bank savings, Summit Credit Union (combined CDs), Harbor 401(k), Cedar Brokerage IRA, savings bonds, Stock A, and Stock B.

## Import from Excel or CSV

Already tracking savings in a spreadsheet? Click **Import Excel / CSV** and choose an .xlsx, .xls, or .csv file. The file is read only in your browser and never uploaded.

- Detects three common layouts automatically: months down the rows with accounts across the columns, accounts down the rows with months across the columns, or a long list with Date, Account, and Balance columns. You can switch the layout if the guess is wrong.
- Handles title rows above the table, multiple sheets (pick one from the Sheet list), common date formats (Excel dates, 2026-01, 1/31/2026, Jan 2026, January 2026, Jan-26), and currency formatting such as $1,234.56 or (50.00).
- Skips rows and columns named Total, Grand Total, Net Worth, Gross Worth, Sum, Change, or Notes so totals are not counted twice.
- Shows a preview where you can include or exclude accounts, rename them, change their category, set your yearly goal, and choose **Replace existing data** or **Merge into existing data**.
- **Download template (.xlsx)** in the same window gives a starter spreadsheet with example accounts and months.

Spreadsheet reading uses [SheetJS Community Edition](https://sheetjs.com/) 0.20.3 (Apache-2.0), stored in `vendor/`.

## Monthly update scripts

`monthly/` has optional Python helpers that turn monthly statements into an update file for the **Add history** button:

- `monthly/build_update.py 2026-12 [--inputs monthly/inputs/2026-12.json] [--commit]` reads statements from `~/Downloads`, prints a review table, and writes `monthly/updates/2026-12-update.json`.
- `monthly/bond_value.py 2026-11` totals savings bond values with the public TreasuryDirect Savings Bond Calculator, using only each bond's denomination and issue date.

The scripts expect specific statement file formats and expect local `monthly/config.json` and `monthly/ledger.json` files. `sample/demo-config.json` and `sample/demo-ledger.json` show the expected format with made-up values. Real balance data (`*.json` outside `sample/`) is git-ignored on purpose.

## Project notes

See `GOAL.md` for the original goals of the project.
