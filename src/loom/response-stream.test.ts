import {expect,it,vi} from 'vitest';
import {http} from './network';
import {streamOpenAIResponse} from './response-stream';
vi.mock('./network',async importOriginal=>({...await importOriginal<typeof import('./network')>(),http:vi.fn()}));
it('previews split UTF-8 events before returning the final usage-bearing response',async()=>{
    const final={status:'completed',usage:{input_tokens:7,output_tokens:3}};
    const events=[{type:'response.output_text.delta',delta:'세로'},{type:'response.output_text.delta',delta:'축'},{type:'response.completed',response:final}];
    const bytes=Buffer.from(events.map(e=>'data: '+JSON.stringify(e)+'\r\n\r\n').join(''));
    vi.mocked(http).mockImplementationOnce(async(_url,_signal,opts)=>{
        for(const byte of bytes)opts?.onData?.(Buffer.from([byte]));
        return {status:200,headers:{},bytes:Buffer.alloc(0)};
    });
    const preview=vi.fn();
    expect(await streamOpenAIResponse('https://example.org',new AbortController().signal,{}, {},preview)).toEqual(final);
    expect(preview.mock.calls).toEqual([['세로'],['세로축']]);
});
