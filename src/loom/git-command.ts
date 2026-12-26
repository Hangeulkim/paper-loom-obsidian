import {execFile} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join,isAbsolute} from 'node:path';
import {promisify} from 'node:util';

let cached:string|undefined;
export async function gitCommand(){
    if(process.platform!=='win32')return 'git';
    if(cached&&existsSync(cached))return cached;
    const locations=[join(process.env.ProgramFiles||'C:\\Program Files','Git','cmd'),
        join(process.env.LOCALAPPDATA||'','Programs','Git','cmd'),...(process.env.PATH||'').split(';')];
    const find=(dirs:string[])=>dirs.filter(isAbsolute).map(dir=>join(dir,'git.exe')).find(existsSync);
    cached=find(locations);
    if(!cached){
        const shell=join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
        const command="Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | ForEach-Object { $_.InstallLocation }";
        const {stdout}=await promisify(execFile)(shell,['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,timeout:10000});
        cached=find(stdout.trim().split(/\r?\n/).map(root=>join(root,'dependencies','native','git','cmd')));
    }
    if(!cached)throw Error('Windows에서 Git 실행 파일을 찾지 못했습니다.');
    return cached;
}
