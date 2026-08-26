import zlib from 'node:zlib'; import fs from 'node:fs';
import { newBuf, renderFace, getPx } from '../web/render.js';
import { CHARACTERS } from '../web/characters.js';
const SC=8;
function writePNG(file,w,h,rgb){const raw=Buffer.alloc((w*3+1)*h);for(let y=0;y<h;y++){raw[y*(w*3+1)]=0;rgb.copy(raw,y*(w*3+1)+1,y*w*3,(y+1)*w*3);}const idat=zlib.deflateSync(raw);const crcT=[];for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;crcT[n]=c>>>0;}const chunk=(t,d)=>{const len=Buffer.alloc(4);len.writeUInt32BE(d.length);const body=Buffer.concat([Buffer.from(t,'ascii'),d]);let c=0xFFFFFFFF;for(const b of body)c=crcT[(c^b)&0xFF]^(c>>>8);const crc=Buffer.alloc(4);crc.writeUInt32BE((c^0xFFFFFFFF)>>>0);return Buffer.concat([len,body,crc]);};const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=2;fs.writeFileSync(file,Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',idat),chunk('IEND',Buffer.alloc(0))]));}
const P=(o={})=>Object.assign({eyeL:0,eyeR:0,open:0,smile:0,brow:0,wide:0,pucker:0,hx:0,hy:0,hr:0,expr:0},o);
const poses=JSON.parse(process.argv[3]||'[{}]').map(P);
const idx=+process.argv[2];
const cols=poses.length, cw=128*SC+8, W=cols*cw+8, H=64*SC+16;
const rgb=Buffer.alloc(W*H*3,24); const buf=newBuf();
poses.forEach((p,c)=>{renderFace(buf,CHARACTERS[idx],p);const ox=8+c*cw,oy=8;
 for(let y=0;y<64;y++)for(let x=0;x<128;x++){const on=getPx(buf,x,y);
  for(let sy=0;sy<SC;sy++)for(let sx=0;sx<SC;sx++){const i=((oy+y*SC+sy)*W+(ox+x*SC+sx))*3;rgb[i]=on?120:0;rgb[i+1]=on?240:0;rgb[i+2]=on?255:8;}}});
writePNG(new URL('../preview_out/one.png',import.meta.url).pathname,W,H,rgb);
