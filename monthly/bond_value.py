#!/usr/bin/env python3
"""Value of a list of U.S. Series EE savings bonds for a month, from TreasuryDirect's public Savings Bond Calculator.

    python3 monthly/bond_value.py 2026-11            # one month, each bond and the total
    python3 monthly/bond_value.py 2025-12 2026-11    # a range of months, one total per month

Only the denomination and issue date of each bond are sent (listed in config.json under "bonds").
Serial numbers are never entered. Read-only: it just asks the calculator for values.
"""
import html, http.cookiejar, json, os, re, sys, time, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
URL = 'https://www.treasurydirect.gov/BC/SBCPrice'
HIDDEN = ['SerialNumList', 'IssueDateList', 'SeriesList', 'DenominationList', 'IssuePriceList', 'InterestList', 'YTDInterestList',
          'ValueList', 'InterestRateList', 'NextAccrualDateList', 'MaturityDateList', 'NoteList']


def _opener():
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    op.addheaders = [('User-Agent', 'Mozilla/5.0 (personal savings tracker)')]
    op.open(URL, timeout=30).read()          # first visit sets the session cookie
    return op


def bond_value(op, redemption, denom, issue, series='EE'):
    """redemption and issue look like '11/2026' and '01/2000'. Returns (value, issue_price, interest, rate)."""
    form = {n: '' for n in HIDDEN}
    form.update({'RedemptionDate': redemption, 'Series': series, 'Denomination': str(denom), 'SerialNumber': '', 'IssueDate': issue,
                 'btnAdd.x': '1', 'OldRedemptionDate': '782', 'ViewPos': '0'})
    page = op.open(URL, urllib.parse.urlencode(form).encode(), timeout=30).read().decode('utf-8', 'replace')
    for row in re.findall(r'<tr[^>]*>(.*?)</tr>', page, re.S):
        cells = [re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', c))).strip() for c in re.findall(r'<t[dh][^>]*>(.*?)</t[dh]>', row, re.S)]
        if len(cells) >= 10 and cells[1] == series and re.fullmatch(r'\$[\d,]+\.\d\d', cells[9]):
            m = lambda s: float(s.replace('$', '').replace(',', ''))
            return m(cells[9]), m(cells[6]), m(cells[7]), cells[8]
    raise RuntimeError(f'calculator gave no value for ${denom} {series} issued {issue} as of {redemption}')


def bonds_total(month, verbose=False, op=None):
    cfg = json.load(open(f'{HERE}/config.json'))
    op = op or _opener()
    y, m = month.split('-')
    total = 0.0
    for b in cfg['bonds']:
        v, price, interest, rate = bond_value(op, f'{m}/{y}', b['denomination'], b['issue_date'])
        total += v
        if verbose:
            print(f"  ${b['denomination']:<4} {b['issue_date']}  paid ${price:7.2f}  interest ${interest:7.2f}  rate {rate:>6}  value ${v:8.2f}")
        time.sleep(0.15)
    return round(total, 2)


if __name__ == '__main__':
    months = sys.argv[1:]
    if not months:
        sys.exit(__doc__)
    if len(months) == 2:                      # a range
        (y1, m1), (y2, m2) = (map(int, x.split('-')) for x in months)
        months = [f'{y1 + (m1 - 1 + i) // 12}-{(m1 - 1 + i) % 12 + 1:02d}' for i in range((y2 - y1) * 12 + m2 - m1 + 1)]
    op = _opener()
    for mo in months:
        t = bonds_total(mo, verbose=len(months) == 1, op=op)
        print(f'{mo}  total ${t:,.2f}')
