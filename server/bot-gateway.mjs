import { uid, now } from './db.mjs';

// Real inbound gateway handlers for Discord & Slack bots (clean-room replacement for Loci inbound/gateway)

const recentEvents = [];

export function handleSlackEvent(body) {
  // Official Slack Events API URL verification challenge
  if (body?.type === 'url_verification' && body?.challenge) {
    return { status: 200, payload: { challenge: body.challenge } };
  }
  const event = {
    id: uid(),
    platform: 'slack',
    channel: body?.event?.channel || 'unknown',
    user: body?.event?.user || 'unknown',
    text: body?.event?.text || '',
    receivedAt: now(),
  };
  recentEvents.unshift(event);
  if (recentEvents.length > 50) recentEvents.pop();
  return { status: 200, payload: { ok: true, eventId: event.id } };
}

export function handleDiscordEvent(body) {
  // Discord Interaction PING (type 1) -> PONG (type 1)
  if (body?.type === 1) {
    return { status: 200, payload: { type: 1 } };
  }
  const event = {
    id: uid(),
    platform: 'discord',
    channel: body?.channel_id || 'unknown',
    user: body?.member?.user?.username || body?.author?.username || 'unknown',
    text: body?.data?.options?.[0]?.value || body?.content || '',
    receivedAt: now(),
  };
  recentEvents.unshift(event);
  if (recentEvents.length > 50) recentEvents.pop();
  return {
    status: 200,
    payload: {
      type: 4,
      data: { content: `fossai received: ${String(event.text).slice(0, 120)}` },
    },
  };
}

export function listGatewayEvents() {
  return recentEvents;
}
