import {spawn} from 'node:child_process';
import {access,mkdtemp,rm,stat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {isAbsolute,join,delimiter} from 'node:path';
import {readUsage,type TokenUsage} from './ai-usage';

export async function claudeCodeExecutable(configured=''){
    const name=process.platform==='win32'?'claude.exe':'claude';
    const explicit=configured.trim();
    if(explicit&&!isAbsolute(explicit))throw new Error('Claude Code 실행 파일의 전체 경로를 입력하세요.');
    const dirs=[join(homedir(),'.local','bin'),
        ...(process.platform==='win32'&&process.env.LOCALAPPDATA?[
            join(process.env.LOCALAPPDATA,'Microsoft','WinGet','Links'),
            join(process.env.LOCALAPPDATA,'Microsoft','WinGet','Packages','Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe'),
        ]:[]),
        ...(process.env.PATH||'').split(delimiter).map(dir=>dir.trim().replace(/^"|"$/g,'')),
    ];
    for(const file of explicit?[explicit]:dirs.filter(dir=>isAbsolute(dir)).map(dir=>join(dir,name))){
        if(process.platform==='win32'&&!/\.exe$/i.test(file))continue;
        try{if(!(await stat(file)).isFile())continue;await access(file,constants.X_OK);return file;}catch{/* Try the next installed binary. */}
    }
    throw new Error(explicit?'지정한 Claude Code 실행 파일을 찾을 수 없습니다.':'Claude Code CLI를 찾을 수 없습니다. 설치 후 claude auth login을 실행하세요.');
}

function run(binary:string,args:string[],cwd:string,input:string,signal:AbortSignal,timeout:number){
    signal.throwIfAborted();
    return new Promise<{code:number|null;stdout:string}>((resolve,reject)=>{
        const child=spawn(binary,args,{cwd,windowsHide:true,shell:false,signal,stdio:['pipe','pipe','ignore']});
        const timer=setTimeout(()=>{child.kill();reject(new Error('Claude Code 응답 대기 시간이 초과됐습니다.'));},timeout);
        let stdout='',bytes=0;
        child.stdout.setEncoding('utf8').on('data',(chunk:string)=>{
            bytes+=Buffer.byteLength(chunk);
            if(bytes>8*1024*1024){child.kill();reject(new Error('Claude Code 응답 크기 제한을 초과했습니다.'));return;}
            stdout+=chunk;
        });
        child.stdin.on('error',()=>{});
        child.on('error',()=>{clearTimeout(timer);reject(signal.aborted?signal.reason:new Error('Claude Code를 실행할 수 없습니다.'));});
        child.on('close',code=>{clearTimeout(timer);resolve({code,stdout});});
        child.stdin.end(input);
    });
}

async function checkLogin(binary:string,signal:AbortSignal){
    const {code,stdout}=await run(binary,['auth','status'],tmpdir(),'',signal,15000);
    if(code===0){
        try{if(JSON.parse(stdout).loggedIn===true)return;}catch{/* Ignore unrecognized status output. */}
    }
    throw new Error('Claude Code 로그인 상태를 확인할 수 없습니다. 터미널에서 claude auth status 또는 claude auth login을 실행하세요.');
}

export async function claudeCodeLoginStatus(path:string,signal:AbortSignal){
    await checkLogin(await claudeCodeExecutable(path),signal);
    return 'Claude Code 로그인 확인 완료';
}

const streamArgs=['--print','--input-format','stream-json','--output-format','stream-json','--verbose',
    '--no-session-persistence','--no-chrome','--setting-sources','',
    '--settings',JSON.stringify({disableAllHooks:true}),
    '--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--disallowedTools','mcp__*'];

export async function claudeCodeModels(path:string,signal:AbortSignal){
    const binary=await claudeCodeExecutable(path);
    await checkLogin(binary,signal);
    const requestId='paper-loom-models';
    const input=JSON.stringify({type:'control_request',request_id:requestId,request:{subtype:'initialize'}})+'\n';
    const cwd=await mkdtemp(join(tmpdir(),'paper-loom-claude-'));
    try{
        const {code,stdout}=await run(binary,[...streamArgs,'--tools',''],cwd,input,signal,15000);
        signal.throwIfAborted();
        const models=new Map<string,string>();
        if(code===0) for(const line of stdout.split(/\r?\n/)){
            let event;
            try{event=JSON.parse(line);}catch{continue;}
            const reply=event?.response;
            if(event?.type!=='control_response'||reply?.request_id!==requestId||reply.subtype!=='success'||!Array.isArray(reply.response?.models))continue;
            for(const item of reply.response.models){
                if(typeof item?.value!=='string'||!item.value.trim())continue;
                models.set(item.value,typeof item.displayName==='string'&&item.displayName.trim()?item.displayName:item.value);
            }
            break;
        }
        if(!models.size)throw new Error('Claude Code에서 지원 모델 목록을 받지 못했습니다.');
        return Array.from(models,([id,name])=>({id,name}));
    }finally{await rm(cwd,{recursive:true,force:true});}
}

export async function askClaudeCode(path:string,model:string,system:string,prompt:string,signal:AbortSignal,
    image?:Buffer,schema?:Record<string,unknown>,onUsage?:(usage:TokenUsage|null)=>Promise<void>,webSearch=false){
    const binary=await claudeCodeExecutable(path);
    await checkLogin(binary,signal);
    const cwd=await mkdtemp(join(tmpdir(),'paper-loom-claude-'));
    try{
        const args=[...streamArgs,'--tools',webSearch?'WebSearch':'','--system-prompt',system];
        if(webSearch)args.push('--allowedTools','WebSearch','--max-turns','5');
        if(model.trim())args.push('--model',model.trim());
        if(schema)args.push('--json-schema',JSON.stringify(schema));
        const content:[{type:'text';text:string},...{type:'image';source:{type:'base64';media_type:'image/png';data:string}}[]]=[{type:'text',text:prompt}];
        if(image)content.push({type:'image',source:{type:'base64',media_type:'image/png',data:image.toString('base64')}});
        const input=JSON.stringify({type:'user',session_id:'',parent_tool_use_id:null,message:{role:'user',content}})+'\n';
        const {code,stdout}=await run(binary,args,cwd,input,signal,300000);
        signal.throwIfAborted();
        let result:{type?:string;subtype?:string;is_error?:boolean;result?:string;structured_output?:unknown;usage?:unknown}|undefined;
        let searched=false,subscriptionDenied=false;
        for(const line of stdout.split(/\r?\n/)){
            let event;
            try{event=JSON.parse(line);}catch{continue;}
            if(event?.type==='result')result=event;
            if(event?.type==='assistant'&&event.error==='oauth_org_not_allowed')subscriptionDenied=true;
            if(webSearch&&event?.type==='assistant'&&Array.isArray(event.message?.content)){
                searched ||= event.message.content.some((item:{name?:string})=>item.name==='WebSearch');
            }
        }
        if(subscriptionDenied)throw new Error('Claude Code에서 현재 계정의 구독 사용을 거부했습니다 (oauth_org_not_allowed). Claude 계정과 구독 상태를 확인하세요.');
        if(code!==0||!result||result.is_error||result.subtype!=='success')throw new Error('Claude Code 요청이 실패했습니다. CLI 버전, 로그인 및 사용 한도를 확인하세요.');
        const answer=schema&&result.structured_output!==undefined?JSON.stringify(result.structured_output):result.result;
        if(typeof answer!=='string'||!answer.trim())throw new Error('Claude Code의 텍스트 응답이 없습니다.');
        await onUsage?.(readUsage(result.usage,'anthropic'));
        if(webSearch&&!searched)throw new Error('Claude Code 웹 검색 실행을 확인하지 못했습니다.');
        return answer;
    }finally{await rm(cwd,{recursive:true,force:true});}
}
