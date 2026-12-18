#!/usr/bin/env python3
"""Build one month's update file for the savings page from the statements in ~/Downloads.

    python3 monthly/build_update.py 2026-12 [--inputs monthly/inputs/2026-12.json] [--commit]

Reads (from ~/Downloads):
  Maple Bank         high-yield savings transactions CSV (maple-savings*.csv): deposits, withdrawals, interest
  Summit Credit Union  one statement per account, SUMMIT-STMT_<next month>01_*.PDF: balances, interest, deposits/withdrawals (to/from the checking account)
  Harbor 401(k)      the contributions CSV (header: Transaction Name,Type,Pay Date,Amount,Completion Date)
  Cedar Brokerage    IRA month-end statement, IRA-Statement<MM><last day><YYYY>.pdf: ending value and "Additions"
Bonds are valued automatically by the TreasuryDirect Savings Bond Calculator (bond_value.py).
Things no statement gives are typed into the inputs file: 401(k) balance and
stock closing prices (or the balances shown by the stock plan administrator).

Writes monthly/updates/<month>-update.json in the format the page's "Add history" button reads.
With --commit it also records the month in monthly/ledger.json so next month can compare against it.
Nothing here ever prints addresses or account numbers.
"""
import argparse, calendar, csv, glob, json, os, re, subprocess, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bond_value import bonds_total

HERE = os.path.dirname(os.path.abspath(__file__))
DOWNLOADS = os.path.expanduser('~/Downloads')
ACCOUNTS = ['maple', 'summit', 'harbor401k', 'cedarira', 'bonds', 'stocka', 'stockb']
NAMES = {'maple': 'Maple Bank savings', 'summit': 'Summit Credit Union (combined CDs)', 'harbor401k': 'Harbor 401(k)', 'cedarira': 'Cedar Brokerage IRA', 'bonds': 'Bonds', 'stocka': 'Stock A', 'stockb': 'Stock B'}
money = lambda s: float(s.replace('$', '').replace(',', '').strip())
r2 = lambda v: round(v + 1e-9, 2)


def pdf_text(path):
    return subprocess.run(['pdftotext', '-layout', path, '-'], capture_output=True, text=True, check=True).stdout


def next_month(month):
    y, m = map(int, month.split('-'))
    return (y + 1, 1) if m == 12 else (y, m + 1)


def prev_month(month):
    y, m = map(int, month.split('-'))
    return f'{y - 1}-12' if m == 1 else f'{y}-{m - 1:02d}'


# ---------- Summit Credit Union: one statement per account, dated the 1st of the following month ----------
ACH = re.compile(r'^\s*\d\d/\d\d/\d{4}\s+ACH (Deposit|Withdrawal).*?\$([\d,]+\.\d\d)\s+\$[\d,]+\.\d\d', re.M)


def read_summit(month):
    ny, nm = next_month(month)
    files = sorted(glob.glob(f'{DOWNLOADS}/SUMMIT-STMT_{ny}{nm:02d}01_*.PDF'))
    if not files:
        return None
    bal = interest = flows = 0.0
    for f in files:
        t = pdf_text(f)
        e = re.search(r'Ending Balance\s+\$([\d,]+\.\d\d)', t)
        if not e:
            continue
        bal += money(e.group(1))
        i = re.search(r'Interest Paid this Period\s+\$([\d,]+\.\d\d)', t)
        interest += money(i.group(1)) if i else 0
        for kind, amt in ACH.findall(t):
            flows += money(amt) if kind == 'Deposit' else -money(amt)
    return {'balance': r2(bal), 'interest': r2(interest), 'flows': r2(flows), 'statements': len(files)}


# ---------- Cedar Brokerage IRA: statement dated the last day of the month ----------
def read_ira(month):
    y, m = map(int, month.split('-'))
    path = f'{DOWNLOADS}/IRA-Statement{m:02d}{calendar.monthrange(y, m)[1]:02d}{y}.pdf'
    if not os.path.exists(path):
        return None
    t = pdf_text(path)
    end = re.search(r'Ending Account Value\s*(?:\*\*)?\s+\$?([\d,]+\.\d\d)', t)
    add = re.search(r'^\s*Additions\s+(-|[\d,]+\.\d\d)\s+(-|[\d,]+\.\d\d)', t, re.M)
    per = re.search(r'([A-Z][a-z]+) (\d+), (\d{4}) - ([A-Z][a-z]+) (\d+), (\d{4})', t)
    if not end or not add:
        return None
    two_months = bool(per and per.group(1) != per.group(4))
    return {'balance': money(end.group(1)), 'added': 0.0 if add.group(1) == '-' else money(add.group(1)), 'two_month_statement': two_months}


# ---------- Maple Bank high-yield savings CSV ----------
def read_maple(month, prev_balance):
    files = sorted(glob.glob(f'{DOWNLOADS}/maple-savings*.csv'), key=os.path.getmtime)
    if not files:
        return None
    y, m = map(int, month.split('-'))
    name = calendar.month_name[m]
    ny, nm = next_month(month)
    flows = interest = 0.0
    found_interest = False
    for r in csv.DictReader(open(files[-1], encoding='utf-8')):
        mo, d, yr = map(int, r['Transaction date'].split('/'))
        amt = float(r['Amount'])
        if r['Type'] == 'Interest payment':
            # "<Month> interest" is posted on the 1st-3rd of the next month
            if r['Description'].startswith(name) and (yr, mo) == (ny, nm):
                interest += amt; found_interest = True
        elif (yr, mo) == (y, m):
            flows += amt
    bal = None if prev_balance is None else r2(prev_balance + flows + interest)
    return {'flows': r2(flows), 'interest': r2(interest), 'interest_posted': found_interest, 'balance': bal}


# ---------- Harbor 401(k) contributions CSV ----------
def read_401k(month):
    best = None
    for f in sorted(glob.glob(f'{DOWNLOADS}/*.csv'), key=os.path.getmtime, reverse=True):
        with open(f, encoding='utf-8-sig') as fh:
            if fh.readline().strip().startswith('Transaction Name,Type,Pay Date'):
                best = f; break
    if not best:
        return None
    y, m = map(int, month.split('-'))
    mine = work = 0.0
    for r in csv.DictReader(open(best, encoding='utf-8-sig')):
        mo, d, yr = map(int, r['Completion Date'].split('/'))
        if (yr, mo) != (y, m):
            continue
        amt = money(r['Amount'])
        if r['Transaction Name'].startswith('My'): mine += amt
        elif r['Transaction Name'].startswith('Employer'): work += amt
    return {'mine': r2(mine), 'work': r2(work)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('month', help='YYYY-MM')
    ap.add_argument('--inputs', help='JSON file with typed-in numbers')
    ap.add_argument('--commit', action='store_true', help='record this month in monthly/ledger.json')
    a = ap.parse_args()
    month = a.month
    if not re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])', month):
        sys.exit('Month must look like 2026-12')
    cfg = json.load(open(f'{HERE}/config.json'))
    ledger = json.load(open(f'{HERE}/ledger.json'))
    prev = ledger['balances'].get(prev_month(month), {})
    inp = json.load(open(a.inputs)) if a.inputs else {}
    bal, added, notes, missing = {}, {}, [], []

    mc = read_summit(month)
    if mc:
        bal['summit'] = mc['balance']
        added['summit'] = {'mine': mc['flows']}
        if 'summit' in prev:
            resid = r2(mc['balance'] - prev['summit'] - mc['interest'] - mc['flows'])
            if abs(resid) > 0.05:
                notes.append(f"Summit Credit Union: ${resid:,.2f} of change is not explained by interest or checking-account transfers (a move between Summit accounts, or a statement missing?)")
    else:
        missing.append('Summit Credit Union statements (SUMMIT-STMT_...PDF dated the 1st of next month)')

    fi = read_ira(month)
    if fi:
        bal['cedarira'] = fi['balance']
        added['cedarira'] = {'mine': fi['added']}
        if fi['two_month_statement']:
            notes.append('Cedar Brokerage: this statement covers two months; "added" is for both months combined.')
    else:
        missing.append(f'Cedar Brokerage IRA statement (IRA-Statement{month[5:]}<last day>{month[:4]}.pdf)')

    wf = read_maple(month, prev.get('maple'))
    if wf:
        added['maple'] = {'mine': wf['flows']}
        if 'maple' in inp:
            bal['maple'] = inp['maple']
        elif wf['balance'] is not None:
            bal['maple'] = wf['balance']
            if not wf['interest_posted']:
                notes.append("Maple Bank: this month's interest has not posted yet, so the balance leaves it out. Type the balance from the app into inputs (\"maple\") for the exact figure.")
    else:
        missing.append('Maple Bank savings CSV (maple-savings*.csv)')

    vw = read_401k(month)
    if vw:
        added['harbor401k'] = vw
    else:
        missing.append('Harbor 401(k) contributions CSV')
    if 'harbor401k' in inp:
        bal['harbor401k'] = inp['harbor401k']
    else:
        missing.append('401(k) balance (type it into inputs as "harbor401k")')

    if 'bonds' in inp:
        bal['bonds'] = inp['bonds']
    else:
        try:
            bal['bonds'] = bonds_total(month)      # TreasuryDirect Savings Bond Calculator, only denomination + issue date sent
        except Exception as e:
            missing.append(f'Bonds total (calculator unreachable: {e}); type it into inputs as "bonds"')

    for key, close_key, share_key in (('stocka', 'stocka_close', 'stocka'), ('stockb', 'stockb_close', 'stockb')):
        shares = inp.get(f'{share_key}_shares', cfg['shares'][share_key])
        if key in inp:
            bal[key] = inp[key]
        elif close_key in inp:
            bal[key] = r2(shares * inp[close_key])
        else:
            missing.append(f'{NAMES[key]}: balance (inputs "{key}") or closing price ("{close_key}")')

    # ---------- review table ----------
    print(f'\nMonth-end update for {month}\n')
    print(f'{"Account":24}{"last month":>14}{"this month":>14}{"change":>12}')
    tot_new = tot_old = 0.0
    for k in ACCOUNTS:
        old, new = prev.get(k), bal.get(k)
        tot_old += old or 0
        tot_new += new or 0
        chg = '' if old is None or new is None else f'{new - old:+,.2f}'
        print(f'{NAMES[k]:24}{(f"{old:,.2f}" if old is not None else "-"):>14}{(f"{new:,.2f}" if new is not None else "MISSING"):>14}{chg:>12}')
    print(f'{"Gross Worth":24}{tot_old:>14,.2f}{tot_new:>14,.2f}{tot_new - tot_old:>+12,.2f}')
    print('\nMoney in / out this month (net of money taken out):')
    for k, v in added.items():
        parts = ', '.join(f'{f} {x:,.2f}' for f, x in v.items())
        print(f'  {NAMES[k]:24}{parts}')
    for n in notes:
        print('\nNOTE:', n)
    if missing:
        print('\nSTILL NEEDED:')
        for x in missing:
            print('  -', x)
        print('\nNo update file written (every account needs a balance so the page does not carry stale numbers forward).')
        sys.exit(2)

    out = {'balances': {month: bal}, 'added': {month: added}}
    path = f'{HERE}/updates/{month}-update.json'
    json.dump(out, open(path, 'w'), indent=1)
    print(f'\nWrote {path}\nLoad it with the page\'s "Add history" button.')
    if a.commit:
        ledger['balances'][month] = bal
        json.dump(ledger, open(f'{HERE}/ledger.json', 'w'), indent=1)
        print('Recorded in monthly/ledger.json.')


if __name__ == '__main__':
    main()
