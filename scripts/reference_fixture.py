"""Generate only invented product evidence. Run from signed repository."""
from pathlib import Path
import sys,json,base64,secrets
# Practice gets fresh identifiers, ratings and row placement. The automated
# rehearsal stays reproducible. Never reuse a completed person's answers.
fresh=sys.argv[2] in ('guided','drill')
# Only the unattended regression for a pristine scanned sheet keeps the
# former page. Human practice uses a real scope question on visible artwork.
blank_control=sys.argv[2]=='pagehold'
models=['Q-'+secrets.token_hex(2).upper(),'W-'+secrets.token_hex(2).upper()] if fresh else ['T-Q','U-X']
sys.path.insert(0,str(Path.cwd()/'scripts'))
from reference_study import *
from test_reference_inventory import claim
from reference_inventory import ISSUES
run=archive(str(Path(sys.argv[1]).resolve()))
assert sys.argv[2].isascii() and sys.argv[2].replace('-','').isalnum()
root=archive(str(run.parent/(run.name+'-'+sys.argv[2])),True)
parent=root/'fixture'
parent.mkdir()
def generate(model,count):
 rows=[]
 objects=[b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Kids ['+b' '.join(b'%d 0 R'%(4+2*i) for i in range(count))+b'] /Count %d >>'%count,b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
 def row(n,concept,val,unit,y,passage,loc,**extra):
  rows.append(claim(concept,val,unit=unit,subject=model,meaning=val+(' rated' if unit else ''),conditions=[],restrictions=[],evidence=[dict(page=n,locator=loc,passage=passage,box=[.075,(792-y-20)/792,.85,.044])]))
  rows[-1].update(extra)
 inspection=[]
 for n in range(1,count+1):
  lines=[]
  def show(y,line,x=50):
   lines.append(f'BT /F1 13 Tf {x} {y} Td ({line}) Tj ET')
   return line
  show(745,f'FICTIONAL EQUIPMENT   |   {model}   |   Page {n} of {count}')
  show(726,f'Fictional Research Fixtures   |   Order {model}-A   |   Edition 7')
  if n==1:
   show(705,'Model             Circuit            Rating')
   sibling='Z-'+secrets.token_hex(2).upper() if fresh else 'Z-T'
   other=str(secrets.choice([35,39,42,46,50]) if fresh else 45)+' A'
   y_other,y_ours=(625,668) if fresh and secrets.randbelow(2) else (668,625)
   genuine=show(y_other,sibling+'             Output 01       Rated current '+other)
   show(y_ours,model+'             Output 01       See ratings below')
   line=show(595,'Output 01     Rated current 5 A     Rated voltage 12 V')
   for quantity,val,unit in [('current','5 A','A'),('voltage','12 V','V')]:
    row(n,'Output 01 '+quantity,val,unit,595,line,'Output 01')
   show(552,'Wiring diagram')
   lines.extend(['1 w 60 488 120 25 re S 180 500 m 380 500 l S 380 488 130 25 re S'])
   show(496,'Input J',75);show(496,'Switch K',397)
   row(n,'Input to switch','Input J to Switch K','',500,'Input J -- Switch K','Wiring diagram',kind='relationship',scope='Input')
   row(n,'Output 02 current','6 A','A',370,show(370,'Output 02 Rated current 6 A - dry locations only'),'Output 02',restrictions=['dry locations only'])
   show(221,'Auxiliary circuit')
   row(n,'Output 03 power','36 W','W',180,show(180,'Output 03 Rated power 36 W'),'Output 03')
   scope=show(443,model+' and '+sibling+'    Shared supply    Input limit 18 A *')
   note=show(418,'* 18 A at 20 C only. Reduce load at higher temperatures.')
   disputed=show(320,'Reserve circuit: 2 A / 3 A. See option schedule.')
   show(138,'Remote enable: see optional addendum, not included.')
   inspection.append(dict(page=n,visible=True,text=model+' outputs, '+sibling+' separate, dry only on 02',visual='J to K, ratings table',concern=''))
  else:
   label=f'Output {n+2:02}'
   val=str(n+7)+' A'
   y=700-(n%3)*249
   row(n,label+' current',val,'A',y,show(y,label+' Rated current '+val),label)
   inspection.append(dict(page=n,visible=True,text=label+' '+val,visual='One rating, no figures on page '+str(n),concern=''))
  if count==2 and n==1:
   row(1,'Output 04 current','9 A','A',280,show(280,'Output 04 Rated current 9 A'),'Output 04')
  if n==1:
   # One intact quotation is deliberately applied to the wrong product.
   # A reader can verify the text but must still inspect the column owner.
   row(n,'Output 01 current',other,'A',y_other,genuine,'Output 01 sibling row')
   row(n,'Shared supply current','18 A','A',443,scope,'Shared supply',scope='input',meaning='18 A limit',conditions=['at 20 C'],restrictions=['Reduce load at higher temperatures'])
   rows[-1]['evidence'].append(dict(page=n,locator='Supply footnote',passage=note,box=[.075,354/792,.85,.044]))
   row(n,'Reserve current','2 A','A',320,disputed,'Reserve circuit',meaning='2 A option')
   row(n,'Remote enable','not specified','',138,'Remote enable: see optional addendum, not included.','Remote enable',kind='unavailable',uncertainty='Addendum absent')
  if count==2 and n==2:
   lines=[];rows.pop()
   if blank_control:
    inspection[-1]=dict(page=2,visible=True,text='No text on second page',visual='Plain white page',concern='')
   else:
    show(722,'INSTALLATION SUPPLEMENT    |    Output 02')
    show(674,model+' and '+sibling+'   /   harness options')
    lines.extend(['1 w 55 515 493 103 re S 55 567 m 548 567 l S'])
    show(588,'Harness M     Enclosed use above 35 C     Limit output to 4 A')
    show(537,'Harness N     Open air only                         See standard rating')
    show(465,'Identify the harness by the suffix on the installation label.')
    show(421,'The model number alone does not specify the installed harness.')
    inspection[-1]=dict(page=2,visible=True,text='Output 02 harness options',visual='Two conditional rows',concern='')
  stream=('\n'.join(lines)+'\n').encode()
  objects.extend([b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents %d 0 R >>'%(len(objects)+2),b'<< /Length %d >>\nstream\n'%len(stream)+stream+b'endstream'])
 pdf=b'%PDF-1.4\n';offsets=[]
 for i,obj in enumerate(objects):
  offsets.append(len(pdf));pdf+=b'%d 0 obj\n'%(i+1)+obj+b'\nendobj\n'
 size=len(objects)+1
 pdf+=b'xref\n0 %d\n0000000000 65535 f \n'%size+b''.join(b'%010d 00000 n \n'%o for o in offsets)+b'trailer\n<< /Root 1 0 R /Size %d >>\nstartxref\n%d\n'%(size,len(pdf))+b'%%EOF\n'
 # Rasterize our fictional artwork. The provider fixture and renderer
 # receive only the resulting image-only manual. No external font needed.
 import subprocess,zlib
 objs=[objects[0],b'<< /Type /Pages /Kids ['+b' '.join(b'%d 0 R'%(3+3*i) for i in range(count))+b'] /Count %d >>'%count]
 for number in range(1,count+1):
  draft=subprocess.run(['pdftoppm','-f',str(number),'-l',str(number),'-singlefile','-gray','-r','144','-'],input=pdf,capture_output=True,check=True)
  raw=draft.stdout
  assert raw.startswith(b'P5') and len(raw)>1224*1584
  im=zlib.compress(raw[-1224*1584:])
  content=b'q 612 0 0 792 0 0 cm /Im Do Q\n'
  objs.extend([b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im %d 0 R >> >> /Contents %d 0 R >>'%(len(objs)+3,len(objs)+2),b'<< /Length %d >>\nstream\n'%len(content)+content+b'endstream',b'<< /Type /XObject /Subtype /Image /ColorSpace /DeviceGray /Width 1224 /Height 1584 /BitsPerComponent 8 /Filter /FlateDecode /Length %d >>\nstream\n'%len(im)+im+b'\nendstream'])
 pdf=b'%PDF-1.4\n';offsets=[]
 for i,obj in enumerate(objs):
  offsets.append(len(pdf));pdf+=b'%d 0 obj\n'%(i+1)+obj+b'\nendobj\n'
 size=len(objs)+1
 pdf+=b'xref\n0 %d\n0000000000 65535 f \n'%size+b''.join(b'%010d 00000 n \n'%o for o in offsets)+b'trailer\n<< /Root 1 0 R /Size %d >>\nstartxref\n%d\n'%(size,len(pdf))+b'%%EOF\n'
 both={}
 for side in 'AB':
  claims=[rows[0 if side=='A' else 1],rows[2],rows[3],*rows[5:]]
  claims=json.loads(compact(claims))
  if side=='B':
   for c in claims[3:]:
    c['concept']=c['concept'].lower()
    c['evidence'][0]['locator']=c['evidence'][0]['locator'].lower()
  claims=[c for c in claims if side=='A' or c['evidence'][0]['locator'].lower()!='output 01 sibling row']
  for c in claims:
   if side=='B' and c['concept'].lower()=='reserve current':
    c.update(concept='Reserve current',literal='3 A',meaning='3 A option')
    c['evidence'][0]['locator']='Reserve circuit'
   if count==2 and c['concept'].lower()=='output 04 current':
    c['concept']='Output 41 current'
  both[side]=dict(inspection=inspection,answer=dict(rendered_pages=list(range(1,count+1)),absences=([dict(page=2,locator="whole page",reason="Blank final page" if blank_control else "Harness option not identified for this model")] if count==2 else []),claims=claims))
 both['C']=dict(inspection=inspection,answer=dict(sealed_pair='',checks=dict(zip(ISSUES,['P1 auxiliary omitted','P1 5 A and 12 V','Check sibling ownership','02 dry only','Different quantities','03 separate','Input J to K','No fitted observations'])),findings=[dict(category='omission',targets=[],proposal=rows[4],reason='Auxiliary circuit p1 absent from both lists')]))
 return pdf,both
plans=[];selected=[];responses={}
for k,model,count in [(1,models[0],2),(2,models[1],40)]:
 pdf,responses[model]=generate(model,count)
 identity=dict(model=model,manufacturer='Fictional Research Fixtures',part=model+'-A')
 wire=compact(dict(input=[dict(content=[dict(text=compact(identity).decode()),dict(type='input_file',file_data='data:application/pdf;base64,'+base64.b64encode(pdf).decode())])]))
 manifest=dict(edition='Edition 7',binding=dict(identity=identity,media='application/pdf',bytes=len(pdf),digest='sha256:'+digest(pdf)),pages=list(range(1,count+1)),wire_bytes=len(wire),quote=dict(payload_sha256=digest(wire)))
 plans.append(dict(manifest=manifest,hash=digest(compact(manifest))))
 put(parent/f'{k}-request.json',wire)
 path=parent/f'{k}.pdf'
 put(path,pdf)
 selected.append((k,path))
scope=dict(plans=plans)
old=dict(scope=scope,digest=digest(compact(scope)))
write_json(parent/'PROPOSED.json',old)
write_json(parent/'replies.json',responses)
pin=initialize(root,parent,old['digest'],selected)
write_json(parent/'pin.json',dict(pin=pin))
print(root.name,pin)
