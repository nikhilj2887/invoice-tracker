import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import type { CompanySettings, InvoiceWithDetails } from './supabase';
import { safeImageUrl } from './pdfGenerator';

export type PdfTemplate = 'modern' | 'classic';
type BrandImage = { data: string; width: number; height: number };
type Assets = { logo?: BrandImage; signature?: BrandImage };

const themes = {
  modern: { accent: '#0F766E', heading: '#132D42', surface: '#EFF6F5' },
  classic: { accent: '#34465B', heading: '#202B36', surface: '#F3F4F6' },
};

function text(value: unknown): string {
  const s = String(value ?? '').normalize('NFC').replace(/\r\n?/g,'\n').replace(/[\u00a0\u202f]/g,' ').replace(/[\u2010-\u2014]/g,'-').replace(/[\u2018\u2019]/g,"'").replace(/[\u201c\u201d]/g,'"').replace(/\u2026/g,'...');
  // The embedded standard PDF font supports Latin-1. Never silently replace
  // other scripts: leave the existing Unicode-capable browser print path.
  if (/[^\x20-\x7e\xa0-\xff\n\t]/.test(s)) throw new Error('This invoice contains text outside the direct PDF font. Use Print / Save PDF to preserve all characters.');
  return s.replace(/\t/g,'    ');
}

const money = (n: number, currency: string) => currency + ' ' + Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const date = (key: string) => new Date(key+'T00:00:00Z').toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'});
const join = (...fields: unknown[]) => fields.map(text).filter(Boolean).join('\n');
const fit = (asset: BrandImage, maxW: number, maxH: number) => { const scale=Math.min(maxW/asset.width,maxH/asset.height);return [asset.width*scale, asset.height*scale] as const; };

export function buildDirectInvoicePdf(invoice: InvoiceWithDetails, settings: CompanySettings, template: PdfTemplate, assets: Assets = {}) {
  const doc = new jsPDF({ orientation:'portrait', unit:'mm', format:'a4', compress:true }) as jsPDF & { lastAutoTable?: { finalY: number } };
  const theme = themes[template];
  doc.setProperties({title:'Invoice '+text(invoice.invoice_number),author:text(settings.company_name),subject:'Client invoice'});
  doc.setFont('helvetica','normal');
  const W=210,H=297,M=15;
  const bodyWidth=W-M*2;
  doc.setFillColor(theme.accent);doc.rect(0,0,W,3,'F');
  doc.setTextColor(theme.heading);doc.setFont('helvetica','bold');doc.setFontSize(25);doc.text('INVOICE',M,19);
  doc.setFontSize(11);doc.setTextColor(theme.accent);
  const numberLines=doc.splitTextToSize(text(invoice.invoice_number),assets.logo?112:bodyWidth) as string[];
  if(numberLines.length>8)throw new Error('Invoice number is too long for direct PDF. Use Print / Save PDF.');
  doc.text(numberLines,M,26);
  if(assets.logo) {
    const [w,h]=fit(assets.logo,42,19);doc.addImage(assets.logo.data,'PNG',W-M-w,10,w,h);
  }
  const metaY=Math.max(34,28+Math.max(0,numberLines.length-1)*5);
  autoTable(doc,{
    startY:metaY,margin:{left:M,right:M,top:20,bottom:18},theme:'plain',tableWidth:bodyWidth,
    body:[
      [{content:'FROM\n'+join(settings.company_name,settings.company_address,settings.company_email,settings.company_phone),styles:{fillColor:theme.surface}},
       {content:'BILL TO\n'+join(invoice.client?.name||'Client unavailable',invoice.client?.address,invoice.client?.email,invoice.client?.phone),styles:{fillColor:theme.surface}}],
      [{content:'Invoice date: '+date(invoice.invoice_date)+'\nDue date: '+date(invoice.due_date)},
       {content:'Currency: '+invoice.currency+'\nStatus: '+text(invoice.status)}],
    ],
    styles:{font:'helvetica',fontSize:10,cellPadding:4,textColor:'#243447',overflow:'linebreak',valign:'top'},
    columnStyles:{0:{cellWidth:bodyWidth/2},1:{cellWidth:bodyWidth/2}},rowPageBreak:'avoid',
  });
  // AutoTable records its finalY across pages, including rows taller than a page.
  let y=(doc.lastAutoTable?.finalY??metaY)+6;
  autoTable(doc,{
    startY:y,margin:{left:M,right:M,top:20,bottom:18},tableWidth:bodyWidth,theme:'striped',
    head:[['Description','Qty','Unit price','Amount']],
    body:invoice.invoice_items.map(i=>[text(i.description),String(i.quantity),money(i.price,invoice.currency),money(i.total,invoice.currency)]),
    headStyles:{fillColor:theme.heading,textColor:'#FFFFFF',fontStyle:'bold'},
    styles:{font:'helvetica',fontSize:9,cellPadding:3,overflow:'linebreak',valign:'top'},
    alternateRowStyles:{fillColor:'#F5F8FA'},columnStyles:{0:{cellWidth:80},1:{cellWidth:18,halign:'right'},2:{cellWidth:41,halign:'right'},3:{cellWidth:41,halign:'right'}},
    showHead:'everyPage',rowPageBreak:'avoid',
  });
  y=(doc.lastAutoTable?.finalY??y)+7;
  const ensure=(height:number)=>{if(y+height>H-18){doc.addPage();y=20;}};
  ensure(35);
  autoTable(doc,{
    startY:y,tableWidth:98,margin:{left:W-M-98,right:M,top:20,bottom:18},theme:'plain',
    body:[
      ['Subtotal',money(invoice.subtotal,invoice.currency)],
      ['Tax',money(invoice.tax,invoice.currency)],
      [{content:'TOTAL',styles:{fontStyle:'bold',fillColor:theme.accent,textColor:'#FFFFFF'}},
       {content:money(invoice.total,invoice.currency),styles:{fontStyle:'bold',fillColor:theme.accent,textColor:'#FFFFFF'}}],
    ],
    styles:{font:'helvetica',fontSize:11,cellPadding:3,textColor:'#243447'},
    columnStyles:{0:{cellWidth:31},1:{cellWidth:67,halign:'right'}},
  });
  y=(doc.lastAutoTable?.finalY??y)+8;
  if(invoice.notes) {
    ensure(20);
    autoTable(doc,{startY:y,tableWidth:bodyWidth,margin:{left:M,right:M,top:20,bottom:18},theme:'plain',
      head:[['Notes']],body:[[text(invoice.notes)]],headStyles:{fillColor:theme.surface,textColor:theme.heading},
      styles:{font:'helvetica',fontSize:10,cellPadding:3,overflow:'linebreak',textColor:'#243447'},showHead:'firstPage'});
    y=(doc.lastAutoTable?.finalY??y)+8;
  }
  if(assets.signature){ensure(25);const [w,h]=fit(assets.signature,45,16);doc.addImage(assets.signature.data,'PNG',W-M-w,y,w,h);doc.setDrawColor('#8CA0AE');doc.line(W-M-50,y+h+2,W-M,y+h+2);doc.setFontSize(9);doc.setTextColor(theme.heading);doc.text('Authorized signature',W-M,y+h+7,{align:'right'});}
  const pages=doc.getNumberOfPages();
  for(let p=1;p<=pages;p++){
    doc.setPage(p);doc.setDrawColor('#D6E0E8');doc.line(M,H-14,W-M,H-14);doc.setFont('helvetica','normal');doc.setFontSize(8);doc.setTextColor('#526779');
    doc.text('Invoice '+text(invoice.invoice_number).slice(0,60),M,H-9);doc.text('Page '+p+' of '+pages,W-M,H-9,{align:'right'});
  }
  return doc;
}

async function loadBrandImage(url: string | null | undefined, label: string): Promise<BrandImage | undefined> {
  if(!url)return undefined;
  const safe=safeImageUrl(url);
  if(!safe)throw new Error(label+' URL is not supported. Check company settings.');
  const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),10000);
  let objectUrl='';
  try {
    const response=await fetch(safe,{credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
    if(!response.ok)throw new Error('Asset unavailable');
    const blob=await response.blob();
    if(!['image/png','image/jpeg','image/webp'].includes(blob.type)||blob.size>2*1024*1024)throw new Error('Invalid asset');
    objectUrl=URL.createObjectURL(blob);
    const image=new Image();image.src=objectUrl;await image.decode();
    if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>25000000)throw new Error('Invalid dimensions');
    const scale=Math.min(1,900/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas unavailable');
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    return {data:canvas.toDataURL('image/png'),width:canvas.width,height:canvas.height};
  }catch{throw new Error('Unable to embed the company '+label+'. Check the asset or use Print / Save PDF; it has not been silently omitted.');}
  finally{clearTimeout(timeout);if(objectUrl)URL.revokeObjectURL(objectUrl);}
}

export async function downloadInvoiceFile(invoice: InvoiceWithDetails, settings: CompanySettings, template: PdfTemplate) {
  const [logo,signature]=await Promise.all([loadBrandImage(settings.logo_url,'logo'),loadBrandImage(settings.signature_url,'signature')]);
  const doc=buildDirectInvoicePdf(invoice,settings,template,{logo,signature});
  const filename='Invoice-'+invoice.invoice_number.replace(/[^a-zA-Z0-9._-]/g,'_').slice(0,120)+'.pdf';
  doc.save(filename);
}
