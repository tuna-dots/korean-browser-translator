import { AppError,requestLimits } from '../shared/policy.mjs';
export class Scheduler {
  constructor(settings, { now = Date.now, notify = () => {} } = {}) { this.settings = settings; this.now = now; this.notify = notify; this.queue = []; this.active = new Set(); this.started = []; this.paused = false; this.haltReason = null; this.stats = { requests: 0, characters: 0, cacheHits: 0, translated: 0 }; }
  configure(settings) { this.settings = settings; this.pump(); }
  enqueue(run, size = 1, signal) {
    if(signal?.aborted)return Promise.reject(new AppError('cancelled','번역이 취소되었습니다.'));
    if (this.paused) return Promise.reject(new AppError('paused', '번역이 일시 정지되어 있습니다.'));
    if (this.queue.reduce((n,j) => n + j.size, 0) + size > requestLimits(this.settings).maxQueue) return Promise.reject(new AppError('queue_full', '번역 대기열이 가득 찼습니다. 잠시 후 다시 시도해 주세요.'));
    return new Promise((resolve, reject) => {
      const job={run,size,expires:this.now()+90000};
      const cancel=()=>{const index=this.queue.indexOf(job);if(index>=0)this.queue.splice(index,1);job.controller?.abort();job.reject(new AppError('cancelled','번역이 취소되었습니다.'));this.pump();};
      const clean=()=>signal?.removeEventListener('abort',cancel);
      job.resolve=value=>{clean();resolve(value);};job.reject=error=>{clean();reject(error);};
      signal?.addEventListener('abort',cancel,{once:true});this.queue.push(job);this.pump();
    });
  }
  pump() {
    clearTimeout(this.timer);
    const limits=requestLimits(this.settings);
    this.started = this.started.filter(t => this.now() - t < 60000);
    this.queue = this.queue.filter(job => {if(job.expires>this.now())return true;job.reject(new AppError('queue_timeout','대기 시간이 초과되었습니다. 요청 제한을 확인하고 다시 시도해 주세요.'));return false;});
    while (!this.paused && this.queue.length && this.active.size < limits.maxConcurrent) {
      if (this.started.length >= limits.requestsPerMinute) {
        this.timer = setTimeout(() => this.pump(), Math.max(20, 60000 - (this.now() - this.started[0]))); this.timer.unref?.(); break;
      }
      const job = this.queue.shift(); const controller = new AbortController(); job.controller = controller; this.active.add(job); this.started.push(this.now()); this.stats.requests++;
      Promise.resolve().then(() => job.run(controller.signal)).then(value => {
        if (controller.signal.aborted) job.reject(new AppError('cancelled', '번역이 취소되었습니다.')); else job.resolve(value);
      }, job.reject).finally(() => { this.active.delete(job); this.notify(this.status()); this.pump(); });
    }
    this.notify(this.status());
  }
  pause(reason = null) {
    this.paused = true; this.haltReason = reason; clearTimeout(this.timer);
    for (const job of this.queue.splice(0)) job.reject(new AppError('paused', '번역을 중지했습니다.'));
    for (const job of this.active) job.controller.abort(); this.notify(this.status());
  }
  resume() { this.paused = false; this.haltReason = null; this.pump(); }
  status() { return { paused: this.paused, haltReason: this.haltReason, queued: this.queue.reduce((n,j) => n+j.size,0), active: this.active.size, ...this.stats }; }
}
