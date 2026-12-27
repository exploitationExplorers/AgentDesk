const shader = `#version 300 es
precision highp float;
uniform vec4 motion;
uniform vec2 pointer;
#define T motion.x
#define B motion.y
#define R motion.z
#define RED motion.w
mat2 roll(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
vec2 charge(float s){
 float a=T+s;
 float r=.40+.22*sin(2.*T+s)+.045*cos(3.*T+.9*s);
 return vec2(.97*cos(a+.5*sin(2.*T)),sin(a+.62*sin(T+s)))*r+pointer*.092;
}
vec3 heat(){return mix(vec3(1.,.60,.198),vec3(1.,.19,.047),RED);}
vec3 body(vec3 p){
 p.xz=roll(.23*sin(T)+R+pointer.x*.085)*p.xz;
 p.yz=roll(.224*cos(T)+pointer.y*.12)*p.yz;
 p.xy=roll(.087*sin(2.*T))*p.xy;
 return p;
}
float halo(vec2 p,float w){return w*w/(dot(p,p)+w*w);}
`;
export const plane =
  shader +
  `
out vec2 uv;
void main(){
 vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.;
 uv=p*1.55;gl_Position=vec4(p,0.,1.);
}`;
export const ember =
  shader +
  `
in vec2 uv;out vec4 frag;
uniform float pass;
float hash(vec3 p){
 p=fract(p*.1031);p+=dot(p,p.zyx+33.33);return fract((p.x+p.y)*p.z);
}
float haze(vec3 p){
 vec3 i=floor(p),u=fract(p);u=u*u*(3.-2.*u);
 vec2 k=vec2(1.,0.);
 return mix(mix(mix(hash(i),hash(i+k.xyy),u.x),mix(hash(i+k.yxy),hash(i+k.xxy),u.x),u.y),
 mix(mix(hash(i+k.yyx),hash(i+k.xyx),u.x),mix(hash(i+k.yxx),hash(i+1.),u.x),u.y),u.z);
}
void main(){
 vec2 p=uv;float d=length(p);
 if(pass>.5){
  vec2 q=p-charge(1.03),w=p-charge(4.2);
  float e=.6+.35*cos(T+.3);
  float a=halo(q,.135)*e+halo(w,.118)*(1.15-e);
  float f=halo(q,.035)*e+halo(w,.043)*(1.15-e);
  float small=halo(p-charge(2.2),.048);
  float star=exp(-abs(q.y)*314.-abs(q.x)*10.)*e+exp(-abs(w.y)*290.-abs(w.x)*10.)*(1.-e);
  vec3 c=heat()*(.92*a+2.1*f+.55*small+.28*star);
  c+=vec3(1.,.82,.54)*(1.02*f+.21*star);
  c*=1.-smoothstep(.83,1.52,d);
  frag=vec4(c,clamp(.35*a+f,0.,1.));return;
 }
 if(d>1.29)discard;
 vec3 v=body(vec3(p,sqrt(max(.0,1.-d*d))*.57));
 float m=haze(v*3.6+vec3(.64*sin(T),.51*cos(T),.2));
 float n=haze(v*10.+m*2.);
 float smoke=.47*m+.31*n+.22*haze(v*24.+2.*n);
 float w=d+.26*(smoke-.51);
 float cloud=(1.-smoothstep(.09,1.15,w))*(.25+smoke*.82+RED*.56);
 float r=.51-.16*B;
 float core=(1.-smoothstep(r-.21,r+.047+.128*RED,w));
 float hole=smoothstep(.01,.16,w+.057*cos(T));
 vec3 silver=vec3(.92,.93,.93);
 vec3 ash=vec3(.037,.039,.044)+RED*vec3(.258,.001,.0);
 vec3 c=mix(silver,vec3(.52,.50,.48),smoke);
 c=mix(c,vec3(.52,.036,.02),RED*(.52+.34*smoke));
 c=mix(c,ash,core*(.55+.45*hole));
 float a=clamp(cloud*.74+core*.54,0.,1.);
 frag=vec4(c*a,a);
}`;
export const net =
  shader +
  `
layout(location=0) in vec4 pos;
layout(location=1) in vec4 attr;
out vec4 ink;
uniform float layer;
void main(){
 vec3 p=pos.xyz;
 float h=pos.w,k=attr.x,r=attr.y,seed=attr.w;
 float wave=sin(dot(p,vec3(6.,5.,3.))+.94*sin(T)+h*.35)*.044;
 float warp=sin(dot(p,vec3(-6.,3.,5.))+.7*cos(T)+h*.35)*.06;
 float spread=(.735+.258*B)*(1.-.062*RED);
 if(k<1.5)spread=.48-.145*B;
 if(k>2.5)spread=1.;
 p=body(p);
 p*=spread*(1.+wave+warp+.032*sin(T+5.*h));
 p.xy+=.023*vec2(cos(5.*p.y+h+T),sin(4.*p.x+h+T));
 p.xy*=1.+.08*p.z;
 float front=.52+.45*p.z;
 float weight=.26+.74*front;
 float g=halo(p.xy-charge(1.03),.147)*(.71+.36*cos(T))+
         halo(p.xy-charge(4.2),.154)*(.74-.36*cos(T));
 g+=halo(p.xy-charge(2.2),.091)*.62;
 float flash=pow(.5+.5*cos(2.*T+seed*34.+p.x*6.),5.);
 float brightness=smoothstep(.01,.6,g)*(.38+flash*1.4);
 float alpha=(.14+.79*r)*weight*(k>1.5?1.16:1.0);
 vec3 coal=mix(vec3(.025,.027,.030),vec3(.28,.014,.006),RED);
 vec3 fiber=mix(coal,vec3(.83,.83,.82),smoothstep(.72,1.,seed)*.77);
 if(layer<.5){
   ink=vec4(fiber,1.)*alpha*(.61+.36*front);
 }else if(layer<1.5){
   ink=vec4(fiber,1.)*alpha*(.63+.51*front);
   gl_PointSize=1.3+4.5*seed*seed*weight;
 }else{
   float e=.016*flash+(.238+.092*RED)*brightness;
   if(k>2.5)e+=.04*flash;
   vec3 hot=mix(heat(),vec3(1.,.91,.64),.61*flash);
   if(layer>2.5){
    gl_PointSize=3.+8.*flash+18.*brightness;
    e*=.8+1.32*flash;
   }
   ink=vec4(hot*e,e*.65);
 }
 gl_Position=vec4(p.xy/1.55,0.,1.);
}`;
export const line =
  shader +
  `
in vec4 ink;out vec4 frag;void main(){frag=ink;}`;
export const speck =
  shader +
  `
in vec4 ink;out vec4 frag;uniform float layer;
void main(){
 vec2 v=(gl_PointCoord-.5)*2.;float d=dot(v,v);
 frag=ink*(layer<2.?1.-smoothstep(.04,1.,d):(.95*exp(-42.*d)+.23*exp(-5.5*d)));
}`;
