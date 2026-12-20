import { ApiError } from './api';

export async function managementRequest<T>(path:string, options:RequestInit = {}):Promise<T> {
  let response:Response;
  try {
    response = await fetch('/api/native' + path, { ...options, credentials:'same-origin',
      headers:{...(options.body instanceof FormData ? {} : {'Content-Type':'application/json'}),'X-Sensi-Request':'1',...options.headers} });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0,'network');
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const detail = typeof body?.detail === 'string' ? body.detail : Array.isArray(body?.detail)
      ? body.detail.map((item:{loc?:string[];msg?:string}) => (item.loc?.slice(1).join('.') || '') + ': ' + item.msg).join(' · ') : 'request_failed';
    throw new ApiError(response.status,detail);
  }
  return response.status === 204 ? undefined as T : await response.json() as T;
}
export const managementApi = {
  get:<T>(path:string,signal?:AbortSignal) => managementRequest<T>(path,{signal}),
  post:<T>(path:string,data:unknown = {}) => managementRequest<T>(path,{method:'POST',body:JSON.stringify(data)}),
  patch:<T>(path:string,data:unknown) => managementRequest<T>(path,{method:'PATCH',body:JSON.stringify(data)}),
  put:<T>(path:string,data:unknown) => managementRequest<T>(path,{method:'PUT',body:JSON.stringify(data)}),
  remove:(path:string) => managementRequest<void>(path,{method:'DELETE'}),
  upload:async(file:File) => {const form = new FormData();form.append('file',file);return managementRequest<{url:string;filename:string;media_type:string;size:number}>('/admin/uploads',{method:'POST',body:form});},
};
export function downloadText(filename:string,text:string,type='text/plain') {
  const url=URL.createObjectURL(new Blob([text],{type}));
  const link=document.createElement('a');link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export async function downloadReport(path:string,filename:string) {
  let response:Response;
  try {response=await fetch('/api/native'+path,{credentials:'same-origin',headers:{'X-Sensi-Request':'1'}});}catch{throw new ApiError(0,'network');}
  if(!response.ok) throw new ApiError(response.status,'request_failed');
  const url=URL.createObjectURL(await response.blob());const link=document.createElement('a');link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}


export interface GenerationJob<T> { id:string; kind:string; status:'running'|'succeeded'|'failed'; result?:T; error?:string; error_status?:number; progress?:unknown }

/** Polls a background generation job until it finishes; transient network/proxy errors are retried.
 *  First poll after `first` (15 s: no course is ready sooner), then every `interval` (10 s); `onProgress`
 *  receives the progress a running job publishes. */
export async function waitForJob<T>(id:string, signal?:AbortSignal, { first = 15000, interval = 10000, onProgress }:{ first?:number; interval?:number; onProgress?:(progress:unknown)=>void } = {}):Promise<T> {
  let failures = 0, delay = first;
  for (;;) {
    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
      const timer = setTimeout(resolve, delay);
      signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); }, { once:true });
    });
    delay = interval;
    let job:GenerationJob<T> | null = null;
    try {
      job = (await managementApi.get<{ job:GenerationJob<T> }>(`/integration/jobs/${encodeURIComponent(id)}`, signal)).job;
      failures = 0;
    } catch (error) {
      // Only connection drops and proxy error pages (no JSON detail) are worth retrying.
      const transient = error instanceof ApiError && (error.status === 0 || (error.status >= 500 && error.message === 'request_failed'));
      if (!transient || ++failures > 5) throw error;
    }
    if (job?.status === 'running' && job.progress !== undefined) onProgress?.(job.progress);
    if (job?.status === 'succeeded') return job.result as T;
    if (job?.status === 'failed') throw new ApiError(job.error_status ?? 500, job.error ?? 'request_failed');
  }
}
