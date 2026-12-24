"""Summary of all simulated runs (simulate.js). SIMULATED data: never report it as a user pilot."""
import glob, os
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
d = pd.concat([pd.read_csv(f) for f in sorted(glob.glob(os.path.join(HERE, 'out', 'runs', '*.csv')))], ignore_index=True)
assert (d.simulated == 'yes').all()
OUT = ['password_only', 'email_code', 'authenticator', 'emergency', 'blocked']
PAT = ['steady', 'typical', 'mobile']
VER = {'carma': 'CARMA', 'v3': 'Version 3 (B2)', 'static': 'Old 2FA (B1)'}

# every version must have seen exactly the same logins
key = ['pattern', 'seed', 'user', 'day', 'hour', 'place', 'location', 'vpn', 'wrong_passwords']
base = d[d.profile == 'carma'][key].reset_index(drop=True)
for v in ('v3', 'static'):
    assert base.equals(d[d.profile == v][key].reset_index(drop=True)), f'{v} saw different logins'

L = ['SIMULATION, NOT A USER STUDY. 20 virtual users, 14 days, 5 repetitions per habit pattern.',
     'The habits are assumptions (listed in simulate.js); the logins went through the real API.',
     f'{len(base)} different logins, each run under 3 versions ({len(d)} logins in total).', '']


def shares(x):
    return (x.outcome.value_counts(normalize=True).reindex(OUT, fill_value=0) * 100)


L.append('Share of logins in %, all roles (lowest-highest of the 5 repetitions for password only)')
rows = []
for p in PAT:
    for v in VER:
        x = d[(d.pattern == p) & (d.profile == v)]
        per = [shares(g).password_only for _, g in x.groupby('seed')]
        s = shares(x)
        extra = (x.outcome != 'password_only').sum() / x.seed.nunique() / 20 / 2
        rows.append({'habits': p, 'version': VER[v], 'logins': len(x), **{o: round(s[o], 1) for o in OUT},
                     'password_only range': f'{min(per):.0f}-{max(per):.0f}', 'extra steps per user and week': round(extra, 1)})
t = pd.DataFrame(rows)
L += [t.to_string(index=False), '', 'CARMA by role, in %']
c = d[d.profile == 'carma']
rows = [{'habits': p, 'role': r, 'logins': len(x), **{o: round(shares(x)[o], 1) for o in OUT}}
        for p in PAT for r in ('patient', 'doctor', 'insurance_agent', 'admin') for x in [c[(c.pattern == p) & (c.role == r)]]]
L += [pd.DataFrame(rows).to_string(index=False), '', 'CARMA, typical habits: what decides the outcome, in %']
x = c[c.pattern == 'typical'].copy()
x['hours'] = x.hour.between(8, 19).map({True: '8-20 h', False: 'other hours'})
for col in ('shares_location', 'hours', 'place', 'device'):
    for k, g in x.groupby(col):
        L.append(f'  {col:16s} {k:12s} n={len(g):5d}  ' + '  '.join(f'{o} {shares(g)[o]:.0f}' for o in OUT))
g = x[(x.role == 'doctor') & (x.place == 'work') & (x.device == 'trusted') & (x.wrong_passwords == 0)]
for k, q in g.groupby('hours'):
    L.append(f'  doctor at the usual ward PC, {k}: n={len(q)}, password only {shares(q).password_only:.0f} %')
w = x.assign(week=(x.day > 7).map({False: 'week 1', True: 'week 2'})).groupby('week')
L.append('  ' + ', '.join(f'{k}: password only {shares(q).password_only:.0f} %' for k, q in w))
text = '\n'.join(L) + '\n'
open(os.path.join(HERE, 'out', 'simulation_summary.txt'), 'w', encoding='utf-8').write(text)
t.to_csv(os.path.join(HERE, 'out', 'simulation_table.csv'), index=False)
d.to_csv(os.path.join(HERE, 'out', 'simulated_logins.csv'), index=False)
print(text)
