// Source CG slate-only grade, applied to actual radiance before native LUT/fog.
// IDs are stable sourceMaterialID values, not per-GLB material slot numbers.
export function applySourceSlateGrade(shader,rec,calClass){
  const id=Number(rec.id);
  if(calClass!=='roof'||id<19||id>25)return;
  const wing=id<=22;
  // Authored slate roof height. The CG has a light ridge and dark eave,
  // and the central tower rises into a cool/lavender sky highlight.
  const lo=wing?7.00:12.24,hi=wing?10.13:id===25?17.85:15.02;
  const g0=wing?.57:id===25?.69:.74,g1=wing?.98:id===25?.98:.96;
  const f0=wing?.0015:.0025,f1=wing?.0050:.0065;
  const tint=wing?'vec3(1.045,0.965,1.040)':'vec3(1.025,0.985,1.035)';
  const glslHeight='smoothstep('+lo.toFixed(3)+','+hi.toFixed(3)+',vSourceSlateY)';
  const gain='mix('+g0.toFixed(4)+','+g1.toFixed(4)+',slateSlope)'+(wing?'+0.85*smoothstep(8.850,9.950,vSourceSlateY)':'');
  const floor='mix('+f0.toFixed(5)+','+f1.toFixed(5)+',slateSlope)';
  shader.vertexShader='varying float vSourceSlateY;\n'+shader.vertexShader;
  shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvSourceSlateY=(modelMatrix*vec4(transformed,1.0)).y;');
  shader.fragmentShader='varying float vSourceSlateY;\n'+shader.fragmentShader;
  const target=/float gainCal=[\d.]+;\nfloat deltaCal=max\(0\.,[\d.]+-yCal\*gainCal\)\+[\d.]+;/;
  if(!target.test(shader.fragmentShader))throw Error('Missing source material calibration marker for slate grade');
  shader.fragmentShader=shader.fragmentShader.replace(target,'float slateSlope='+glslHeight+';\nfloat gainCal='+gain+';\nfloat deltaCal='+floor+';');
  const grade='gl_FragColor.rgb=gl_FragColor.rgb*gainCal+deltaCal*mix(vec3(1.),gl_FragColor.rgb/max(0.0001,yCal),step(.0001,yCal));';
  if(!shader.fragmentShader.includes(grade))throw Error('Missing source slate radiance marker');
  shader.fragmentShader=shader.fragmentShader.replace(grade,grade+'\ngl_FragColor.rgb*='+tint+';');
}
