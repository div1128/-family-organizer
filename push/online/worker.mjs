// Runs the sender on Cloudflare's free plan, just after every full minute. The clock is one Durable Object with an alarm,
// because an alarm is exact and may use enough processor time. The cron trigger only starts it, and starts it again if it ever stops.
import { DurableObject } from 'cloudflare:workers';
import { Sender } from './sender.mjs';

export class Clock extends DurableObject {
  async wake() {
    const at = await this.ctx.storage.getAlarm();
    if (!at || at < Date.now() - 60e3) await this.ctx.storage.setAlarm(Date.now());
  }
  async alarm() {
    // Set first, so that a failed run never stops the clock
    await this.ctx.storage.setAlarm((Math.floor(Date.now() / 60e3) + 1) * 60e3 + 300);
    try {
      this.sender ||= new Sender(this.env, this.ctx.storage);
      if (await this.sender.tick()) await this.ctx.storage.setAlarm(Date.now() + 500);
    } catch (e) { console.log('Trying again in a minute: ' + (e instanceof SyntaxError ? 'the key or a reply is not complete' : e.message)); }
  }
}

export default {
  async scheduled(event, env) { await env.CLOCK.get(env.CLOCK.idFromName('clock')).wake(); },
};
