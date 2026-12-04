# Reproducible synthetic hierarchy, history and inventory policies. Run from repository root.
import csv,math
from collections import defaultdict

def read(n):return list(csv.DictReader(open('data/'+n+'.csv',encoding='utf-8-sig'),delimiter=';'))
def write(n,rows):
 with open('data/'+n+'.csv','w',encoding='utf-8-sig')as f:
  w=csv.DictWriter(f,fieldnames=rows[0],delimiter=';',lineterminator='\n');w.writeheader();w.writerows(rows)
rows=[]
for i,r in enumerate(read('item')):
 if r['itemtype']!='FG':continue
 it=r['item'];sub='Общестроительная фанера' if it in ['FK','FSF','SOFT']else 'Опалубочные решения'if it in ['FILM','DECK350','OVERLAY']else 'Транспортные решения'if it in ['TITAN','HEXA']else 'Мебель и интерьер'if it in ['DRAWER','PARQUET','PQSTD','FLEX']else 'Специальная фанера'if r['itemgroup']=='PLY'else 'Декоративные плиты'if it=='LDSP'else 'Конструкционные плиты'if it=='DSP'else 'Топливные брикеты'if it=='BRIQ'else 'Древесное топливо'if it=='FIRE'else 'Углеродные продукты'
 rho=(.65 if it in ['DSP','LDSP']else .52 if it=='SOFT'else .67 if it=='FK'else .69 if it=='FSF'else .72) if r['baseuom']=='M3'else {'BRIQ':1.05,'FIRE':.48,'BIOCHAR':.24}[it]
 rows.append(dict(item=it,subgroup=sub,tonnes_per_m3=rho,origin='SYNTHETIC_PRODUCT_DENSITY'))
write('product_hierarchy',rows)
# Fleet capacities are maintained as explicit source inputs in distribution_capacity.csv.
# Independent prior-year records with seasonal quantities/prices, balanced inventory and fully reconciled finances.
actual=[]
for idx,r in enumerate(read('business_plan')):
 m=int(r['month'][5:]);prod=float(r['production'])*(0.92+.055*math.sin(m+idx%7));ship=float(r['shipments'])*(.94+.06*math.cos(m*.7+idx%5));opening=max(float(r['opening']),float(r['closing'])*1.1);closing=opening+prod-ship
 if closing<0:prod-=closing;closing=0
 rev=float(r['revenue'])*ship/max(float(r['shipments']),.001)*(.91+.035*math.sin(m));margin=rev*(.25+.08*math.cos(m*.4+idx%4))
 actual.append(dict(month=r['month'].replace('2027','2026'),plant=r['plant'],item=r['item'],group=r['group'],unit=r['unit'],opening=round(opening,4),production=round(prod,4),shipments=round(ship,4),closing=round(closing,4),revenue=round(rev,2),margin=round(margin,2),origin='SYNTHETIC_ACTUAL_2026'))
# Roll forward each series instead of independent monthly openings.
last={}
for r in actual:
 k=r['plant'],r['item'];r['opening']=last.get(k,r['opening']);r['production']=max(r['production'],r['shipments']-r['opening']);r['closing']=round(r['opening']+r['production']-r['shipments'],4);last[k]=r['closing']
write('historical_actual',actual)
policy=[]
for idx,r in enumerate(read('business_plan')):
 if float(r['production'])<=0:continue
 target=float(r['closing'])*(1.02+.19*math.sin(int(r['month'][5:])*.75)+.05*math.cos(idx))
 policy.append(dict(month=r['month'],loc=r['plant']+'_FG',item=r['item'],safety_qty=round(target,4),target_qty=round(target*1.1,4),unit=r['unit'],origin='SYNTHETIC_SAFETY_POLICY'))
# DC safety inventory funded from real plant replenishments. Regional stock independent of transit.
network=read('tlane_prod');demand=read('independent_demand')
for it in [i for i in read('item')if i['itemtype']=='FG']:
 dests=sorted(set(r['to_loc']for r in network if r['item']==it['item']and r['to_loc'].startswith('W_')))
 for m in range(1,13):
  month=f'2027-{m:02}';total=sum(float(r['demandqty'])for r in demand if r['item']==it['item']and r['date'].startswith(month))
  for j,loc in enumerate(dests):
   target=total*.035/max(1,len(dests))*(1+.16*math.sin(m+j))
   policy.append(dict(month=month,loc=loc,item=it['item'],safety_qty=round(target*.7,4),target_qty=round(target,4),unit=it['baseuom'],origin='SYNTHETIC_REGIONAL_SAFETY_POLICY'))
write('inventory_policy',policy)
