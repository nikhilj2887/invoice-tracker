import { strFromU8,strToU8,zipSync,unzipSync } from 'fflate';
import { headers, MAX_ROWS } from './expenseImport';
import { expenseCategories } from './financeMetrics';
const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
// eslint-disable-next-line no-control-regex -- XML disallows these controls.
const esc=(s:unknown)=>String(s??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
const xml=(body:string)=>'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+body;
const sheet=(rows:(string|number)[][],extra='')=>xml('<worksheet xmlns="'+ns+'"><sheetData>'+rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((v,j)=>typeof v==='number'?'<c r="'+String.fromCharCode(65+j)+(i+1)+'"><v>'+v+'</v></c>':'<c r="'+String.fromCharCode(65+j)+(i+1)+'" t="inlineStr"><is><t xml:space="preserve">'+esc(v)+'</t></is></c>').join('')+'</row>').join('')+'</sheetData>'+extra+'</worksheet>');
export function workbook(rows:(string|number)[][],accountNames:string[]=[]):Uint8Array{
 const template=accountNames.length>0;
 const links=(n:number)=>'<Relationship Id="rId'+n+'" Type="'+rel+'/worksheet" Target="worksheets/sheet'+n+'.xml"/>';
 const docs:Record<string,string>={
 '[Content_Types].xml':xml('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'+(template?'<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>':'')+'</Types>'),
 '_rels/.rels':xml('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
 'xl/workbook.xml':xml('<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets><sheet name="Expenses" sheetId="1" r:id="rId1"/>'+(template?'<sheet name="Lists" sheetId="2" state="hidden" r:id="rId2"/>':'')+'</sheets>'+(template?'<definedNames><definedName name="AccountList">Lists!$A$1:$A$'+accountNames.length+'</definedName><definedName name="CategoryList">Lists!$B$1:$B$'+expenseCategories.length+'</definedName></definedNames>':'')+'</workbook>'),
 'xl/_rels/workbook.xml.rels':xml('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+links(1)+(template?links(2):'')+'</Relationships>'),
 'xl/worksheets/sheet1.xml':sheet([headers,...rows],template?'<dataValidations count="2"><dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="B2:B201"><formula1>AccountList</formula1></dataValidation><dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="D2:D201"><formula1>CategoryList</formula1></dataValidation></dataValidations>':'')
 };
 if(template)docs['xl/worksheets/sheet2.xml']=sheet(Array.from({length:Math.max(accountNames.length,expenseCategories.length)},(_,i)=>[accountNames[i]??'',expenseCategories[i]??'']));
 return zipSync(Object.fromEntries(Object.entries(docs).map(([k,v])=>[k,strToU8(v)])));
}
export function readWorkbook(bytes:Uint8Array):string[][]{
 let count=0,total=0;
 const files=unzipSync(bytes,{filter:f=>{count++;total+=f.originalSize;if(count>100||total>12*1024*1024||f.originalSize>5*1024*1024)throw new Error('Workbook exceeds safe size limits.');if(/vbaProject|externalLinks|\.bin$/i.test(f.name))throw new Error('Macros and external links are unsupported.');return ['xl/workbook.xml','xl/worksheets/sheet1.xml','xl/sharedStrings.xml'].includes(f.name);}});
 function parse(path:string){if(!files[path])throw new Error('Workbook is missing its first worksheet.');const s=strFromU8(files[path]);if(/<!DOCTYPE|<!ENTITY/i.test(s))throw new Error('Invalid workbook XML.');const d=new DOMParser().parseFromString(s,'application/xml');if(d.querySelector('parsererror'))throw new Error('Invalid workbook XML.');return d;}
 const wb=parse('xl/workbook.xml');if(['1','true'].includes(wb.getElementsByTagNameNS(ns,'workbookPr')[0]?.getAttribute('date1904')??''))throw new Error('Use the standard 1900 Excel date system.');
 const strings=files['xl/sharedStrings.xml']?Array.from(parse('xl/sharedStrings.xml').getElementsByTagNameNS(ns,'si')).map(e=>Array.from(e.getElementsByTagNameNS(ns,'t')).map(t=>t.textContent??'').join('')):[];
 const rows:string[][]=[];
 for(const r of Array.from(parse('xl/worksheets/sheet1.xml').getElementsByTagNameNS(ns,'row'))){
   const cells:string[]=[];
   for(const c of Array.from(r.getElementsByTagNameNS(ns,'c'))){
     if(c.getElementsByTagNameNS(ns,'f').length)throw new Error('Replace formulas with values before importing.');
     const type=c.getAttribute('t'),v=c.getElementsByTagNameNS(ns,'v')[0]?.textContent??'';
     const value=type==='inlineStr'?Array.from(c.getElementsByTagNameNS(ns,'t')).map(t=>t.textContent??'').join(''):type==='s'?strings[Number(v)]??'':v;
     if(type==='e')throw new Error('Workbook contains an Excel error cell.');
     const m=/^([A-G])\d+$/.exec(c.getAttribute('r')??'');if(!m){if(value.trim())throw new Error('Use only the seven template columns.');continue;}
     cells[m[1].charCodeAt(0)-65]=value;
   }
   if(cells.some(v=>v?.trim()))rows.push(Array.from({length:headers.length},(_,i)=>cells[i]??''));
   if(rows.length>MAX_ROWS+1)throw new Error('Maximum 200 expenses per workbook.');
 }
 return rows;
}
