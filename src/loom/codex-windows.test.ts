import {afterEach,expect,it,vi} from 'vitest';
import {execFile} from 'node:child_process';
import {access} from 'node:fs/promises';
import {join} from 'node:path';
import {codexExecutable} from './codex';

vi.mock('node:child_process',async importActual=>({
    ...await importActual<typeof import('node:child_process')>(),execFile:vi.fn(),
}));
vi.mock('node:fs/promises',async importActual=>({
    ...await importActual<typeof import('node:fs/promises')>(),access:vi.fn(),
}));

afterEach(()=>{vi.resetAllMocks();vi.unstubAllEnvs();});

it.skipIf(process.platform!=='win32')('resolves the registered Windows install again after the package updates',async()=>{
    const previous='C:\\Program Files\\WindowsApps\\OpenAI.Codex_1.0.0.0_x64__publisher';
    const updated='C:\\Program Files\\WindowsApps\\OpenAI.Codex_2.0.0.0_x64__publisher';
    vi.stubEnv('SystemRoot','C:\\Windows');
    vi.stubEnv('PATH','');
    vi.mocked(access).mockResolvedValue(undefined);
    vi.mocked(execFile).mockImplementation(((_file:unknown,_args:unknown,_options:unknown,callback:(error:null,stdout:string)=>void)=>{
        callback(null,`${vi.mocked(execFile).mock.calls.length===1?previous:updated}\r\n`);
    }) as typeof execFile);

    await expect(codexExecutable()).resolves.toBe(join(previous,'app','resources','codex.exe'));
    await expect(codexExecutable()).resolves.toBe(join(updated,'app','resources','codex.exe'));
});
