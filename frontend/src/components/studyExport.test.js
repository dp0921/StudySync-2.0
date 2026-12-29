jest.mock('jspdf',()=>({jsPDF:jest.fn()}));
import {picture,sections} from './studyExport';
const id='12345678-aaaa-4bbb-bccc-123456789012';
const room='ABCDEF';
const item={id,title:'Diagram'};
test('allow local figures and omit active keys, foreign keys and fenced links',()=>{
  const local='[[figure:'+room+':'+id+']]';
  const blocks=sections([local,local.replace(room,'ZZZZZZ'),'```',local,'```','પ્રકાશસંશ્લેષણ'].join('\n'),room,[item]);
  expect(blocks.map(b=>b.kind)).toEqual(['figure','missing','code','body']);
  expect(blocks[3].text).toEqual('પ્રકાશસંશ્લેષણ');
  expect(JSON.stringify(blocks)).not.toMatch(/ABCDEF|ZZZZZZ/);
});
test('reject more than 50k segments before canvas allocation',()=>{
  expect(()=>picture({strokes:Array(50001).fill({}),figures:[]},'all')).toThrow('50,000');
});
test('export world bounds with offscreen rectangles, including a single selection',()=>{
  const fake={scale:jest.fn(),translate:jest.fn(),resetTransform:jest.fn(),fillRect:jest.fn()};
  const spy=jest.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(fake);
  try {
    const s={type:'rect',strokeId:'a',x0:-100000,y0:-100000,x1:-99900,y1:-99900};
    const data={strokes:[s,{...s,strokeId:'b',x0:100000,y0:100000,x1:100010,y1:100010}],draw:jest.fn(),figures:[],roomId:room,selected:'b'};
    const canvas=picture(data,'all');
    expect(canvas.width*canvas.height).toBeLessThanOrEqual(8000000);
    expect(data.draw).toHaveBeenCalledTimes(2);
    expect(picture(data,'selected').width).toBeLessThan(200);
    expect(data.draw).toHaveBeenCalledTimes(3);
  } finally {spy.mockRestore();}
});
