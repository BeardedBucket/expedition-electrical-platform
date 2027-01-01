"""Review pixels and sampling. Neither blankness nor a mark is a technical judgment."""
from math import floor, ceil
import struct
import zlib
from owner_review import require
from reference_inventory import SAMPLING, sample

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
        audits={}
        unclaimed=[]
        for page in range(1,binding['pages']+1):
            name=f'{publication}-{page}.png'
            marks=raster(page_bytes(name))
            for key,reader,e in observations.get(page,[]):
                if not marks(e['box']):
                    local[key].setdefault('quality_holds',[]).append(
                        dict(cause='reader_locator_without_visible_marks',reader=reader,evidence=e))
            occupied=set()
            for band in range(SAMPLING['bands']):
                y=band/SAMPLING['bands']
                height=1/SAMPLING['bands']
                label=f'p{page}-band{band+1}'
                present=marks([0,y,1,height])
                # An oversize locator crossing two bands cannot account for
                # marks outside its width, or for a blank part of the box.
                def cited_here(box):
                    left,top,width,depth=box
                    start=max(y,top)
                    end=min(y+height,top+depth)
                    return start<end and marks([left,start,width,end-start])
                cited=present and any(cited_here(e['box']) for _,_,e in observations.get(page,[]))
                audits[label]='claimed' if cited else 'unclaimed_marks' if present else 'blank_at_review_scale'
                if present:
                    occupied.add(band)
                    if not cited: unclaimed.append(label)
            for key,row in local.items():
                if row.get('page_question') and row['page']==page and not occupied:
                    row['quality_holds']=[dict(cause='no_visible_page_evidence',page=page)]
            del marks
        # A different, fully supported reading can stand on its own. Do not
        # promote the associated blank citation or count it as corroboration.
        for row in local.values():
            if row.get('quality_holds'):
                invalid={e.get('reader') for e in row['quality_holds']}
                remaining=[k for k in row.get('readings',{}) if k not in invalid]
                row['agreement']=False
                if remaining and not row.get('alternatives'):
                    row['claim']=row['readings'][remaining[0]]
                    row['reasons']=['Check this reading. Another reader cited a region with no visible marks.']
                else:
                    row['quality_only']=True
                    row['reasons']=[]
        info['region_audit']=dict(policy=SAMPLING['version'],bands=audits,
                sample=sample(unclaimed,binding['sha256'],'empty'),purpose='independent_quality_only',
                withheld=[k for k,r in local.items() if r.get('quality_holds')])
        info['workload']['required']=sum(bool(r['reasons']) for r in local.values())
