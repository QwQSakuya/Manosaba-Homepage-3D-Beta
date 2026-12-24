// The web camera is a first-person walker over the actual V37 front garden.
// Metres, Y-up, original eye height 1.7. Each supported geometry tier has an
// explicit finite visibility envelope. A continuous swept circle prevents
// collision/tunneling; movement and looking are real world pose changes.
const rad=d=>d*Math.PI/180;
export const BASE_GENERAL={minX:-.28,maxX:.28,minZ:24.4,maxZ:25,yaw:rad(2.5),pitch:rad(1.5),obstacles:[]};
export const BASE_MOBILE={minX:-.12,maxX:.12,minZ:24.78,maxZ:25,yaw:rad(1.2),pitch:rad(.8),obstacles:[]};
export const CORRIDOR={minX:-.72,maxX:.72,minZ:14.3,maxZ:25,yaw:rad(2.5),pitch:rad(1.5),obstacles:[]};
export const PROVISIONAL_WALK={minX:-4,maxX:4,minZ:8,maxZ:25,yaw:rad(40),pitch:rad(12),obstacles:[]};
const clamp=(lo,v,hi)=>Math.min(hi,Math.max(lo,v));
const radius=.30;
function obstacleHit(x,z,o,r){
 if(o.padded)r=0;
 if(o.kind==='circle')return (x-o.x)**2+(z-o.z)**2<(o.r+r)**2;
 if(o.kind==='rect')return x>o.minX-r&&x<o.maxX+r&&z>o.minZ-r&&z<o.maxZ+r;
 return false
}
export function validPose(x,z,b,r=radius){
 if(x<b.minX-1e-7||x>b.maxX+1e-7||z<b.minZ-1e-7||z>b.maxZ+1e-7)return false;
 if(b.close&&z<b.close.maxZ-1e-7&&(x<b.close.minX-1e-7||x>b.close.maxX+1e-7))return false;
 return !(b.obstacles||[]).some(o=>obstacleHit(x,z,o,r))
}
// Source BVH independently validates the narrow center approach down to z3.2,
// but NOT wide side turns there. Taper the available look range approaching the
// transition, and block crossing z8 until the actual orientation is safe.
export function lookLimits(p,b){
 const c=b.close;if(!c)return {yaw:b.yaw,pitchMin:-b.pitch,pitchMax:b.pitch};
 const nearCenter=p[0]>=c.minX-.15&&p[0]<=c.maxX+.15;
 const t=p[1]<c.maxZ-1e-5||nearCenter&&p[1]<=c.maxZ?1:nearCenter?clamp(0,(c.maxZ+2-p[1])/2,1):0;
 return {yaw:b.yaw+(c.yaw-b.yaw)*t,pitchMin:-b.pitch+(c.pitchMin+b.pitch)*t,pitchMax:b.pitch+(c.pitchMax-b.pitch)*t}
}
function admissible(x,z,p,b){
 if(!validPose(x,z,b))return false;
 if(!b.close||z>=b.close.maxZ-1e-6)return true;
 return Math.abs(p[2])<=b.close.yaw+.001&&p[3]>=b.close.pitchMin-.001&&p[3]<=b.close.pitchMax+.001
}
// Sweep in <=8cm substeps and slide on blocked axes. No passing through
// measured tree/stone obstacles or teleporting across bounds on a slow GPU.
export function sweep(p,dx,dz,b){
 const n=Math.max(1,Math.ceil(Math.hypot(dx,dz)/.08));const q=p.slice();let blocked=false;
 for(let i=0;i<n;i++){
  const x=clamp(b.minX,q[0]+dx/n,b.maxX),z=clamp(b.minZ,q[1]+dz/n,b.maxZ);
  if(Math.abs(x-(q[0]+dx/n))>1e-6||Math.abs(z-(q[1]+dz/n))>1e-6)blocked=true;
  if(admissible(x,z,q,b)){q[0]=x;q[1]=z;continue}
  blocked=true;
  if(admissible(x,q[1],q,b))q[0]=x;
  if(admissible(q[0],z,q,b))q[1]=z;
 }
 return {pose:q,blocked}
}
export function normalizeLimits(raw,defaults=PROVISIONAL_WALK){
 // Coverage comes from independently audited actual source export, never
 // widen to an unverified value merely because a user turns farther.
 const b={...defaults,...raw};
 for(const k of ['minX','maxX','minZ','maxZ'])if(!Number.isFinite(b[k]))b[k]=defaults[k];
 b.yaw=Number.isFinite(raw?.yawDegrees)?rad(raw.yawDegrees):Number.isFinite(b.yaw)?b.yaw:defaults.yaw;
 b.pitch=Number.isFinite(raw?.pitchDegrees)?rad(raw.pitchDegrees):Number.isFinite(b.pitch)?b.pitch:defaults.pitch;
 b.obstacles=Array.isArray(raw?.obstacles)?raw.obstacles:defaults.obstacles;
 if(b.minX>=b.maxX||b.minZ>=b.maxZ)return defaults;
 const c=raw?.close;
 if(c&&Number.isFinite(c.minZ)&&c.minZ<b.minZ&&c.maxZ===b.minZ&&c.minX>=b.minX&&c.maxX<=b.maxX&&c.minX<c.maxX&&Number.isFinite(c.yawDegrees)&&Number.isFinite(c.pitchMinDegrees)&&Number.isFinite(c.pitchMaxDegrees)){
  b.broadMinZ=b.minZ;b.minZ=c.minZ;b.close={...c,yaw:rad(c.yawDegrees),pitchMin:rad(c.pitchMinDegrees),pitchMax:rad(c.pitchMaxDegrees)}
 }
 return b
}
export class Walker{
 constructor(){this.pose=[0,25,0,0];this.input=[0,0];this.velocity=[0,0];this.look=[0,0];this.bounds=BASE_GENERAL;this.speed=2.65;this.sprint=false;this.collisions=0;this.distance=0;this.steps=0}
 limits(b){this.bounds=b;this.pose[0]=clamp(b.minX,this.pose[0],b.maxX);this.pose[1]=clamp(b.minZ,this.pose[1],b.maxZ);const lim=lookLimits(this.pose,b);this.pose[2]=clamp(-lim.yaw,this.pose[2],lim.yaw);this.pose[3]=clamp(lim.pitchMin,this.pose[3],lim.pitchMax);this.look=[this.pose[2],this.pose[3]]}
 setInput(strafe,forward,sprint=false){const d=Math.max(1,Math.hypot(strafe,forward));this.input=[clamp(-1,strafe/d,1),clamp(-1,forward/d,1)];this.sprint=!!sprint}
 turn(dx,dy){const l=lookLimits(this.pose,this.bounds);this.look[0]=clamp(-l.yaw,this.look[0]+dx,l.yaw);this.look[1]=clamp(l.pitchMin,this.look[1]+dy,l.pitchMax)}
 stop(){this.input=[0,0];this.velocity=[0,0]}
 reset(){this.pose=[0,25,0,0];this.look=[0,0];this.stop()}
 step(dt){
  dt=clamp(0,dt,.13);const p=this.pose,old=p.slice(),lookGain=1-Math.exp(-dt*24),l=lookLimits(p,this.bounds);this.look[0]=clamp(-l.yaw,this.look[0],l.yaw);this.look[1]=clamp(l.pitchMin,this.look[1],l.pitchMax);
  p[2]+=(this.look[0]-p[2])*lookGain;p[3]+=(this.look[1]-p[3])*lookGain;
  if(Math.abs(p[2]-this.look[0])<.0003)p[2]=this.look[0];if(Math.abs(p[3]-this.look[1])<.0003)p[3]=this.look[1];
  const [a,f]=this.input,sp=this.speed*(this.sprint?1.35:1),cs=Math.cos(p[2]),sn=Math.sin(p[2]);
  const vx=(a*cs-f*sn)*sp,vz=(-a*sn-f*cs)*sp,k=1-Math.exp(-dt*15);
  this.velocity[0]+=(vx-this.velocity[0])*k;this.velocity[1]+=(vz-this.velocity[1])*k;
  if(Math.abs(this.velocity[0])<.005&&Math.abs(vx)<.005)this.velocity[0]=0;if(Math.abs(this.velocity[1])<.005&&Math.abs(vz)<.005)this.velocity[1]=0;
  const q=sweep(p,this.velocity[0]*dt,this.velocity[1]*dt,this.bounds);
  this.pose=q.pose;
  if(q.blocked)this.collisions++;
  this.distance+=Math.hypot(this.pose[0]-old[0],this.pose[1]-old[1]);
  this.steps++;
  return this.pose
 }
 active(){return Math.hypot(...this.input)>.005||Math.hypot(...this.velocity)>.008||Math.abs(this.pose[2]-this.look[0])+Math.abs(this.pose[3]-this.look[1])>.0004}
}
