import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

/** Decode Google/Strava encoded polyline into [[lat, lng], ...] */
function decodePolyline(encoded: string): Array<[number, number]> {
  const coords: Array<[number, number]> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    result = 0;
    shift = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    coords.push([lat / 1e5, lng / 1e5]);
  }
  return coords;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);

  // 1. Strava Webhook Subscription Verification (GET)
  if (req.method === 'GET') {
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');
    const expectedToken = Deno.env.get('STRAVA_VERIFY_TOKEN') ?? 'runquest-strava-verify';

    if (mode === 'subscribe' && token === expectedToken && challenge) {
      return new Response(JSON.stringify({ 'hub.challenge': challenge }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('Forbidden', { status: 403 });
  }

  // 2. Strava Incoming Activity Push (POST)
  if (req.method === 'POST') {
    try {
      const event = (await req.json()) as {
        object_type?: string;
        aspect_type?: string;
        object_id?: number;
        owner_id?: number;
      };

      if (event.object_type !== 'activity' || event.aspect_type !== 'create' || !event.object_id || !event.owner_id) {
        return new Response(JSON.stringify({ ignored: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
      const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
      const stravaClientId = Deno.env.get('STRAVA_CLIENT_ID') ?? '';
      const stravaClientSecret = Deno.env.get('STRAVA_CLIENT_SECRET') ?? '';

      const adminClient = createClient(supabaseUrl, supabaseServiceKey);

      const { data: conn, error: connErr } = await adminClient
        .from('wearable_connections')
        .select('*')
        .eq('provider', 'strava')
        .eq('provider_athlete_id', String(event.owner_id))
        .eq('auto_sync_enabled', true)
        .maybeSingle();

      if (connErr || !conn) {
        return new Response(JSON.stringify({ status: 'no_matching_connection' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      let accessToken = conn.access_token as string;
      const expiresAtMs = conn.token_expires_at ? new Date(conn.token_expires_at).getTime() : 0;

      // Refresh expired Strava access token automatically
      if (expiresAtMs > 0 && Date.now() > expiresAtMs - 60_000 && conn.refresh_token) {
        const refreshRes = await fetch('https://www.strava.com/oauth/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_id: stravaClientId,
            client_secret: stravaClientSecret,
            grant_type: 'refresh_token',
            refresh_token: conn.refresh_token,
          }),
        });
        const refreshData = await refreshRes.json();
        if (refreshRes.ok && refreshData.access_token) {
          accessToken = refreshData.access_token;
          await adminClient
            .from('wearable_connections')
            .update({
              access_token: refreshData.access_token,
              refresh_token: refreshData.refresh_token ?? conn.refresh_token,
              token_expires_at: refreshData.expires_at
                ? new Date(refreshData.expires_at * 1000).toISOString()
                : conn.token_expires_at,
              updated_at: new Date().toISOString(),
            })
            .eq('id', conn.id);
        }
      }

      // Fetch full workout details (distance, duration, device, polyline)
      const actRes = await fetch(`https://www.strava.com/api/v3/activities/${event.object_id}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!actRes.ok) {
        return new Response(JSON.stringify({ error: 'Failed to fetch Strava activity' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const act = await actRes.json();
      const distanceKm = Number(((act.distance ?? 0) / 1000).toFixed(2));
      const durationSeconds = Math.max(1, Math.round(act.moving_time ?? act.elapsed_time ?? 60));
      const avgSpeedKmh = Number(((act.average_speed ?? 0) * 3.6).toFixed(1));
      const xpEarned = Math.max(10, Math.round(distanceKm * 100));
      const routeCoords = act.map?.summary_polyline ? decodePolyline(act.map.summary_polyline) : [];

      await adminClient.from('synced_wearable_activities').upsert(
        {
          user_id: conn.user_id,
          provider: 'strava',
          external_activity_id: `strava-${event.object_id}`,
          activity_name: act.name || 'Strava Watch Run',
          source_device: act.device_name || 'Smartwatch via Strava',
          distance_km: distanceKm,
          duration_seconds: durationSeconds,
          avg_speed_kmh: avgSpeedKmh,
          avg_heart_rate: act.average_heartrate ? Math.round(act.average_heartrate) : null,
          max_heart_rate: act.max_heartrate ? Math.round(act.max_heartrate) : null,
          elevation_gain_m: Math.round(act.total_elevation_gain ?? 0),
          route_coordinates: routeCoords,
          xp_earned: xpEarned,
          fog_revealed: routeCoords.length > 0,
          synced_at: new Date().toISOString(),
        },
        { onConflict: 'external_activity_id' }
      );

      await adminClient
        .from('wearable_connections')
        .update({ last_synced_at: new Date().toISOString() })
        .eq('id', conn.id);

      return new Response(JSON.stringify({ synced: true, distanceKm, xpEarned }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    } catch (err) {
      return new Response(
        JSON.stringify({ error: err instanceof Error ? err.message : 'Webhook error' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }
  }

  return new Response('Method Not Allowed', { status: 405 });
});
