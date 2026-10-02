// Renders the same pose list as main.cpp with the web renderer and prints it as hex
import { newBuf, renderFace } from '../../web/render.js';
import { CHARACTERS } from '../../web/characters.js';
const K = ['eyeL','eyeR','open','smile','brow','wide','pucker','hx','hy','hr','expr'];
const POSES = [
  [0,0,0,0,0,0,0,0,0,0,0],
  [0,0,25,80,0,0,0,0,0,0,0],
  [0,0,75,0,85,80,0,0,0,0,0],
  [100,0,0,55,0,0,0,0,0,0,0],
  [30,30,0,-45,-90,0,0,0,0,0,0],
  [0,0,0,0,0,0,90,0,0,0,0],
  [25,25,0,-75,60,0,0,0,0,0,0],
  [95,95,65,45,0,0,0,0,0,0,8],
  [100,100,18,15,0,0,0,0,0,0,0],
  [0,0,30,40,20,10,0,40,-25,25,0],
  [0,0,30,40,20,10,0,-50,50,-30,0],
].map(a => Object.fromEntries(K.map((k,i)=>[k,a[i]])));
const buf = newBuf();
for (const ch of CHARACTERS) for (const p of POSES) {
  renderFace(buf, ch, p);
  console.log(Array.from(buf).map(v=>v.toString(16).padStart(2,'0')).join(''));
}
