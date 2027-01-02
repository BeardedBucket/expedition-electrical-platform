"""Review pixels and sampling. Neither blankness nor a mark is a technical judgment."""
from math import floor, ceil
import re
import struct
import zlib
from owner_review import require
from reference_inventory import NUMBER, SAMPLING, names, ownership, sample, same_site

SIGNATURE = b'\x89PNG\r\n\x1a\n'


def chunk(tag, raw):
    return struct.pack('>I',len(raw)) + tag + raw + struct.pack('>I',zlib.crc32(tag + raw))


def display_image(raw):
    # Render once. Lossless true-colour rows with filter zero let the service
    # examine exactly the operator pixels again without another PDF decode.
    header, dimensions, depth, pixels = raw.split(b'\n',3)
    w,h = map(int, dimensions.split())
    require(header == b'P6' and depth == b'255' and w>0 and h>0 and len(pixels)==3*w*h,
            'Incomplete RGB rendering. Check the original publication and PDF renderer.')
    pitch = w*3
    rows = b''.join(b'\0'+pixels[i:i+pitch] for i in range(0,len(pixels),pitch))
    return (SIGNATURE + chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0)) +
            chunk(b'IDAT',zlib.compress(rows)) + chunk(b'IEND',b''))


def raster(image):
    require(image[:8]==SIGNATURE and image[12:16]==b'IHDR' and image[37:41]==b'IDAT',
            'Missing review image. Restore the complete rendered original.')
    w,h = struct.unpack('>II',image[16:24])
    require(w>0 and h>0 and image[8:33]==chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0)),
            'Wrong page encoding')
    size=struct.unpack('>I',image[33:37])[0]
    raw=image[41:41+size]
    require(image[33:]==chunk(b'IDAT',raw)+chunk(b'IEND',b''),'Changed review image')
    pitch=w*3+1
    decoder=zlib.decompressobj()
    pixels=decoder.decompress(raw,h*pitch+1)
    require(len(pixels)==h*pitch and decoder.eof and not decoder.unused_data and
            not any(pixels[::pitch]), 'Incomplete rendered evidence')
    def marked(box):
        x,y,width,height=box
        # Include edge pixels, even a one-channel difference of one. Never
        # use OCR, darkness thresholds or estimated text density for absence.
        x0=floor(w*x); x1=min(w,ceil(w*(x+width)))
        top=floor(h*y); bottom=min(h,ceil(h*(y+height)))
        require(0<=x0<x1<=w and 0<=top<bottom<=h,'Evidence box outside the page')
        return any(pixels.count(255,i*pitch+1+3*x0,i*pitch+1+3*x1)!=3*(x1-x0)
                   for i in range(top,bottom))
    return marked


def inside(span,box):
    x,y,w,h=box
    a,b,s,t=span['box']
    return x<=a+s/2<=x+w and y<=b+t/2<=y+h


def relationship_context(box,marks,spans):
    """White between two strokes can itself be the fact under review.

    Check both flanks along the horizontal and vertical axes within one
    more citation width or height. A distant title never rescues a margin.
    This is only a referral rule. Preserve the entire sheet for inspection
    of terminals, continuity, legends and any qualifying notes.
    """
    x,y,w,h=box
    def ink(u,v,s,t):
        return s>0 and t>0 and marks([u,v,s,t])
    axes=[]
    if ink(max(0,x-w),y,min(w,x),h) and ink(x+w,y,min(w,1-x-w),h):
        axes.append('horizontal')
    if ink(x,max(0,y-h),w,min(h,y)) and ink(x,y+h,w,min(h,1-y-h)):
        axes.append('vertical')
    if not axes:return None
    # Record the declared box and a central cross-section separately.
    # The inner eighth is a diagnostic crop to reduce bleed from the ends
    # of a wide locator. Neither observation classifies the circuit.
    samples=[]
    if 'horizontal' in axes:samples.append([x+7*w/16,y,w/8,h])
    if 'vertical' in axes:samples.append([x,y+7*h/16,w,h/8])
    # Include all printed context. Text extraction can miss faint labels
    # and graphics, so the full page remains the judgeable item.
    return dict(axes=axes,centre_marks=any(map(marks,samples)),box_marks=marks(box),
                samples=samples,context=spans)


# Only flag omissions. No pattern here turns PDF text into a supported fact.
# Preserve printed case and precision, including split value/unit table rows.
MEASURE=re.compile(rf'(?<![\w.+-])({NUMBER})\s*(kW|kA|Ah|Wh|Hz|Nm|A|V|W)(?!\w)')
DIRECTIVE=re.compile(r'\b(?:before|after|unless|only|reduce|limit(?:ed)?|exception|must|shall|'
                     r'inspect|confirm|record|trace|isolate|log|check|verify|resolve)\b',re.I)
BOUND=re.compile(r'\b(?:limit(?:ed)?|maximum|minimum|reduce|exceed|restriction|prohibit(?:ed)?)\b|[≤≥<>]',re.I)
REFERENCE=re.compile(r'\b([A-Za-z]+-?\d+[A-Za-z]*)\s+(?:on\s+)?(?:page|p\.)\s*(\d+)\b',re.I)
FAILURE={
    'reader_locator_without_visible_marks':'The citation misses visible evidence.',
    'no_visible_page_evidence':'No visible evidence was located on this page.',
    'conflicting_model_header_for_same_cell':'Two models were assigned the same header and cell.',
    'literal_conflicts_with_cited_passage':'The value differs from the cited words.',
    'value_located_outside_citation':'The value was located elsewhere on this page.',
    'different_measurement_in_citation':'The marked region contains a different measurement.',
    'unaccounted_named_exception':'A named exception or its required reference is missing.',
}


def numeric_literal(claim):
    unit=claim['unit']
    if not unit or claim['kind'] not in ('rating','restriction'):return None
    value=re.fullmatch(rf'({NUMBER})(?:\s*{re.escape(unit)})?',claim['literal'].strip())
    return value and value[1]


def mentions(value,s):
    return bool(re.search(r'(?<![\w.+-])'+re.escape(value)+r'(?!\d|\.\d)',s))


def axis_site(claim,visible):
    # A plotted point need not contain text. Check whether the same cited
    # chart includes aligned numeric ticks on both axes, with the requested
    # label aligned to the point. Only the operator can validate the reading.
    primary=claim['evidence'][0]
    value=numeric_literal(claim)
    if value is None:return None
    for chart in claim['evidence'][1:]:
        if chart['page']!=primary['page'] or not inside(primary,chart['box']):continue
        ticks=[s for s in visible if re.fullmatch(NUMBER,s['text']) and inside(s,chart['box'])]
        def aligned(tick,other,dim):
            d=tick['box'][dim]+tick['box'][dim+2]/2
            return other['box'][dim]<=d<=other['box'][dim]+other['box'][dim+2]
        for tick in ticks:
            if tick['text']!=value:continue
            for dim in (0,1):
                if not aligned(tick,primary,dim):continue
                if (any(s!=tick and aligned(tick,s,1-dim) for s in ticks) and
                     any(aligned(s,primary,1-dim) and not aligned(s,primary,dim) and
                         any(t!=s and aligned(t,s,dim) for t in ticks) for s in ticks)):
                    return tick
    return None


def wrong_quote(c):
    quoted={v for v,u in MEASURE.findall(c['evidence'][0]['passage']) if u==c['unit']}
    return bool(quoted and numeric_literal(c) not in quoted)


def contradictions(claim,e,visible,sites):
    """Find demonstrable conflicts, never award a positive text match."""
    literal=numeric_literal(claim)
    if literal is None:return
    if wrong_quote(claim):
        yield 'literal_conflicts_with_cited_passage'
    region=[s['text'] for s in visible if inside(s,e['box'])]
    if not any(mentions(literal,s) for s in region):
        # An image-only rating remains reviewable. Only reject a decoy when
        # the cited value is actually elsewhere or the cell says otherwise.
        if any(mentions(literal,s['text']) for s in visible) and not axis_site(claim,visible):
            yield 'value_located_outside_citation'
        elif any(re.fullmatch(NUMBER,s) or MEASURE.search(s) for s in region):
            yield 'different_measurement_in_citation'
    for other in sites:
        if (other['subject']==claim['subject'] or other['concept']!=claim['concept']
                or not same_site(e,other['evidence'][0]) or wrong_quote(other)):continue
        # A row genuinely shared between models can have separate positive
        # headings. Two different model labels placed on the *same* header
        # region and the same cell need new attributable support.
        if any(same_site(a,b) and names(a['passage'],claim['subject']) and
               names(b['passage'],other['subject']) for a in claim['evidence'][1:]
               for b in other['evidence'][1:]):
            yield 'conflicting_model_header_for_same_cell'
            break


def survey_page(page,visible,local,sites,audit):
    """Keep a separate audit of candidate technical obligations.

    A band intersecting a citation gives no semantic credit. Require a
    distinct anchored mention for each quantity, including co-located ones.
    A named cross-reference must survive to a cited target and a reading of
    the exception. A human inspecting an omission cannot fill it by proxy.
    """
    for span in visible:
        raw=span['text']
        candidates=[(k,name,c) for k,name,c in sites if inside(span,c['evidence'][0]['box'])]
        for marker,destination in REFERENCE.findall(raw):
            target=int(destination)
            for key,reader,c in candidates:
                if not numeric_literal(c):continue
                cited=any(e['page']==target and names(e['passage'],marker)
                          for e in c['evidence'][1:])
                stated=any(names(q,marker) for q in c['conditions']+c['restrictions'])
                audit['references'].append(dict(key=key,reader=reader,page=page,target=target,
                                               marker=marker,cited=cited,stated=stated,span=span))
                if not (cited and stated):
                    local[key].setdefault('quality_holds',[]).append(dict(
                        reader=reader,cause='unaccounted_named_exception',evidence=c['evidence'][0],
                        reference=span,target=target))
        quantities=MEASURE.findall(raw)
        if not quantities and re.fullmatch(NUMBER,raw):
            # Standalone table values and axis ticks are opportunities for
            # discovery. Do not treat page numbers or ticks as ratings.
            quantities=[(raw,None)]
        for value,unit in quantities:
            matching=sorted({key for key,name,c in sites if
                             (inside(span,c['evidence'][0]['box']) or
                              (not unit and numeric_literal(c)==value and axis_site(c,visible)==span)) and
                             (not unit or c['unit']==unit) and mentions(value,c['literal']) and
                             not any(h.get('reader')==name for h in local[key].get('quality_holds',()))})
            record=dict(page=page,span=span,value=value,unit=unit,readings=matching)
            audit['located' if matching else 'unclaimed'].append(record)
            if unit and not matching and BOUND.search(raw):
                audit['unmatched_limits'].append(record)
        if DIRECTIVE.search(raw):
            audit['instruction_sites'].append(dict(page=page,span=span,
                                                  nearby=sorted({key for key,_,_ in candidates})))


def screen_regions(queue, page_bytes):
    # Scan one page at a time. No new assertion or reader credit can come
    # from a pixel test. Retain every rejected locator for quality analysis.
    rows=queue['rows']
    for publication,info in queue['diagnostics'].items():
        binding=queue['publications'][publication]
        local={k:r for k,r in rows.items() if r['publication']==publication}
        observations={}
        for key,row in local.items():
            for reader,claim in row.get('readings',{}).items():
                for e in claim['evidence']:
                    observations.setdefault(e['page'],[]).append((key,reader,e))
        survey=queue.get('surveys',{}).get(publication)
        audits={}
        semantic=dict(complete=None,located=[],unclaimed=[],instruction_sites=[],references=[],unmatched_limits=[],
                      contextual=[],unlocated=[],page_status={},oversized=[],inaccessible=[])
        unclaimed=[]
        for page in range(1,binding['pages']+1):
            name=f'{publication}-{page}.png'
            marks=raster(page_bytes(name))
            decoded=survey['pages'][page-1] if survey else dict(spans=[],unlocated=0)
            visible=[s for s in decoded['spans'] if marks(s['box'])]
            if decoded['unlocated'] or len(visible)!=len(decoded['spans']):
                semantic['unlocated'].append(dict(page=page,unlocated=decoded['unlocated'],
                                                   without_ink=len(decoded['spans'])-len(visible)))
            sites=[(k,name,claim) for k,row in local.items()
                   for name,claim in row.get('readings',{}).items() if claim['evidence'][0]['page']==page]
            for key,reader,e in observations.get(page,[]):
                c=local[key]['readings'][reader]
                primary=e is c['evidence'][0]
                context=relationship_context(e['box'],marks,visible) if primary and c['kind']=='relationship' else None
                if context:
                    semantic['contextual'].append(dict(key=key,page=page,reader=reader,**context))
                    prompt='Check both ends, the connecting marks or gap, and the legend on the original sheet.'
                    if prompt not in local[key]['reasons']:local[key]['reasons'].append(prompt)
                if not context and not marks(e['box']):
                    local[key].setdefault('quality_holds',[]).append(
                        dict(cause='reader_locator_without_visible_marks',reader=reader,evidence=e))
                if primary and survey:
                    for cause in contradictions(c,e,visible,[other for _,_,other in sites]):
                        local[key].setdefault('quality_holds',[]).append(
                            dict(cause=cause,reader=reader,evidence=e))
                if oversized(e['box']):
                    semantic['oversized'].append(dict(key=key,reader=reader,evidence=e))
                    question='Check the exact row or diagram. This broad citation leaves other evidence unaccounted for.'
                    if primary and question not in local[key]['reasons']:local[key]['reasons'].append(question)
            survey_page(page,visible,local,sites,semantic)
            occupied=set()
            for band in range(SAMPLING['bands']):
                y=band/SAMPLING['bands']
                height=1/SAMPLING['bands']
                label=f'p{page}-band{band+1}'
                present=marks([0,y,1,height])
                # An oversize locator crossing two bands cannot account for
                # marks outside its width, or for a blank part of the box.
                def cited_here(box):
                    if oversized(box):return False
                    left,top,width,depth=box
                    start=max(y,top)
                    end=min(y+height,top+depth)
                    return start<end and marks([left,start,width,end-start])
                cited=present and any(cited_here(e['box']) and not any(
                    h.get('reader')==reader for h in local[key].get('quality_holds',[]))
                    for key,reader,e in observations.get(page,[]))
                audits[label]='claimed' if cited else 'unclaimed_marks' if present else 'blank_at_review_scale'
                if present:
                    occupied.add(band)
                    if not cited: unclaimed.append(label)
            for key,row in local.items():
                if row.get('page_question') and row['page']==page and not occupied:
                    row['quality_holds']=[dict(cause='no_visible_page_evidence',page=page)]
            checked=info.get('page_checks',{}).get(str(page),{})
            status=page_status(checked,marks,visible,decoded)
            semantic['page_status'][str(page)]=status
            # Independently surface a missed printed limit even if every
            # spatial band was touched. Keep one scoped follow-up per sheet,
            # merging it into an existing absence question where possible.
            # The action records inspection and cannot create an assertion.
            missed=[item for item in semantic['unmatched_limits'] if item['page']==page]
            if missed:
                uid=f'p{page}-scope'
                key=f'{publication}-{uid}'
                row=rows.setdefault(key,dict(id=uid,publication=publication,binding=binding,
                    claim=None,page=page,absences={},box=missed[0]['span']['box'],
                    page_question=True,reasons=[]))
                local[key]=row
                row['unmatched_limits']=missed
                row['reasons'].append('Check the affected model and conditions of an unmatched limit.')
            if status=='blank_notice_only':
                for row in local.values():
                    if row.get('page_question') and row['page']==page:
                        row.update(disposition=status,reasons=[])
            del marks
        # A different, fully supported reading can stand on its own. Do not
        # promote the associated blank citation or count it as corroboration.
        for row in local.values():
            if row.get('quality_holds'):
                for h in row['quality_holds']:h['detail']=FAILURE[h['cause']]
                invalid={e.get('reader') for e in row['quality_holds']}
                remaining=[k for k in row.get('readings',{}) if k not in invalid]
                row['agreement']=False
                if remaining:
                    row['claim']=row['readings'][remaining[0]]
                    row['contradiction']=ownership(row['claim'])=='contradiction'
                    if row.get('alternatives'):
                        allowed=[row['readings'][k] for k in remaining]
                        row['alternatives']={k:v for k,v in row['alternatives'].items() if v in allowed}
                        if len(row['alternatives'])<2:
                            del row['alternatives']
                    row['reasons'].append('Check this reading. Another citation failed the source check.')
                else:
                    row['quality_only']=True
                    row['reasons']=[]
        info['region_audit']=dict(policy=SAMPLING['version'],bands=audits,
                sample=sample(unclaimed,binding['sha256'],'empty'),purpose='independent_quality_only',
                semantic=semantic,
                withheld=[k for k,r in local.items() if r.get('quality_holds')])
        info['workload']['required']=sum(bool(r['reasons']) for r in local.values())


def oversized(box):
    # Crossing every page band in *both* dimensions cannot establish which
    # area was examined. Leave broad context intact for visual comparison.
    span=1-1/SAMPLING['bands']
    return box[2]>=span and box[3]>=span


def page_status(checked,marks,visible,decoded):
    if not marks([0,0,1,1]):
        return 'verified_blank' if checked.get('no_marks') else 'no_visible_support'
    paired=(not checked.get('cited') and set(checked.get('reports',{}))=={'A','B'})
    if (paired and decoded.get('onlyText') and len(visible)==len(decoded['spans'])==1
            and not decoded['unlocated']):
        notice=visible[0]
        if re.fullmatch(r'(?:this )?(?:page|sheet) (?:has |been |is |left |intentionally |deliberately )*blank[.]?',
                        ' '.join(notice['text'].split()),re.I):
            x,y,w,h=notice['box']
            # Include descenders and edge antialiasing of the notice.
            # Additional marks anywhere outside it retain the question.
            x0,y0=max(0,x-h/2),max(0,y-h/2)
            x1,y1=min(1,x+w+h/2),min(1,y+h+h/2)
            if not any(marks(b) for b in [[0,0,x0,1],[0,0,1,y0],[x1,0,1-x1,1],[0,y1,1,1-y1]]
                       if b[2]>0 and b[3]>0):
                return 'blank_notice_only'
    # Edge-tenth classification is a layout hint only. A marginal exception
    # or a signature in a footer can still be consequential.
    if not marks([0,.1,1,.8]):return 'margin_only'
    return 'visible_with_text_sites' if visible else 'visible_without_located_text'
