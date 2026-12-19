<script lang="ts">
  import { onMount } from 'svelte';
  import { enhance } from '$app/forms';
  import { invalidate } from '$app/navigation';
  import type { Dashboard } from '$lib/contracts';
  let { data, form } = $props();
  let live = $state<Dashboard>();
  let refreshError = $state(false);
  let activePage = $derived(data.page);
  let summary = $derived(
    live && (!data.summary || live.version >= data.summary.version) ? live : data.summary,
  );
  let changedLog = $derived(form && 'logged' in form ? form.logged : undefined);
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  $effect(() => {
    data.summary;
    live = undefined;
  });
  async function refresh() {
    if (activePage !== 'dashboard' || document.hidden) return;
    try {
      const result = await fetch('/api/dashboard/summary');
      if (!result.ok) throw new Error('Refresh failed');
      const next: Dashboard = await result.json();
      const advanced = next.version > (data.summary?.version ?? 0);
      if (!live || next.version >= live.version) live = next;
      if (advanced) await invalidate('habitloop:dashboard');
      refreshError = false;
    } catch {
      refreshError = true;
    }
  }
  onMount(() => {
    const timer = window.setInterval(refresh, 15_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  });
  function formatTime(value: string, zone: string) {
    return new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit', timeZone: zone }).format(
      new Date(value),
    );
  }
</script>

{#if form?.error}<p class="notice error" role="alert">{form.error}</p>{/if}
{#if form && 'message' in form && form.message}<p class="notice" role="status">{form.message}</p>{/if}

{#if data.page === 'onboarding'}
  <header class="page-title">
    <h1>Choose your community</h1>
    <p>Select the community you want to use and set your local time zone.</p>
  </header>
  <section class="panel narrow">
    <form method="POST" action="?/onboarding" use:enhance>
      <h2>Join with an invitation</h2>
      <label>Community invitation code <input name="invite" autocomplete="off" minlength="32" maxlength="64" required /></label>
      <label>Community invite zone <input name="zone" value={data.zone} placeholder="America/New_York" required /></label>
      <button type="submit">Join community</button>
    </form>
    <hr />
    <form method="POST" action="?/onboarding" use:enhance>
      <h2>Set up a community</h2>
      {#if data.tenants?.length}
        <label>
          Community
          <select name="tenant">
            {#each data.tenants as group}<option value={group.id}>{group.name}</option>{/each}
          </select>
        </label>
      {:else}
        <label>Community name <input name="community" required minlength="2" maxlength="70" /></label>
      {/if}
      <label>Time zone <input name="zone" value={data.zone} placeholder="America/New_York" required /></label>
      <button type="submit">Continue</button>
    </form>
  </section>
{:else if data.page === 'dashboard'}
  <header class="page-title">
    <h1>Dashboard</h1>
    <p>Log an activity and follow your habit and challenge progress.</p>
  </header>
  <div class="summary-bar">
    <span>
      {summary?.updatedAt
        ? 'Progress updated at ' + formatTime(summary.updatedAt, data.zone)
        : 'Waiting for a progress summary'}
    </span>
    <button type="button" class="quiet" onclick={refresh}>Refresh progress</button>
  </div>
  {#if changedLog && !summary?.activityIds.includes(changedLog)}<p class="notice" role="status">
      Walk saved. Progress is updating.
    </p>{/if}
  {#if refreshError}<p class="notice error" role="status">
      Refresh failed. The last progress summary is still visible.
    </p>{/if}
  <div class="columns">
    <section>
      <h2>My habits</h2>
      {#each data.snapshot?.habits ?? [] as habit}
        {@const progress = summary?.habits.find((item) => item.id === habit.id)}
        {@const today = data.snapshot?.today?.[habit.id]}
        <hl-summary class="widget">
          <h3>{habit.name}</h3>
          <p class="subtle">{habit.minutes} minute goal · {habit.zone}</p>
          {#if today}
            <p class="occurrence {today.status}" aria-live="polite">Today · <strong>{today.status[0].toUpperCase() + today.status.slice(1)}</strong></p>
          {/if}
          <p>
            <strong>{progress?.streak ?? 0}</strong> day{progress?.streak === 1 ? '' : 's'} in current streak
          </p>
          {#if progress?.recent.length}
            <hl-trend pattern={progress.recent.map((day) => (day.done ? '1' : '0')).join('')}></hl-trend>
            <p class="subtle">
              {progress.recent.filter((day) => day.done).length} completions in the last {progress.recent
                .length} days
            </p>
            <ul class="list">
              {#each progress.recent as day}
                <li><span>{day.date}</span><strong>{day.status ?? (day.done ? 'completed' : 'pending')}</strong></li>
              {/each}
            </ul>
          {/if}
          <form method="POST" action="?/log" class="inline-form" use:enhance>
            <input type="hidden" name="habit" value={habit.id} /><input
              type="hidden"
              name="idempotency"
              value={data.idempotency + '-' + habit.id}
            />
            <label>
              Duration (minutes) <input
                type="number"
                name="minutes"
                min="1"
                max="1440"
                value={habit.minutes}
                required
              />
            </label>
            <button type="submit">Mark done</button>
          </form>
          {#if today?.status === 'pending'}
            <form method="POST" action="?/missed" use:enhance>
              <input type="hidden" name="habit" value={habit.id} />
              <input type="hidden" name="date" value={today.date} />
              <input type="hidden" name="version" value={today.scheduleVersion} />
              <button class="secondary" type="submit">Mark as missed</button>
            </form>
          {/if}
        </hl-summary>
      {:else}<p class="empty">Create your first habit to start tracking.</p>{/each}
      <h2>Recent activity</h2>
      <ul class="list">
        {#each (data.snapshot?.logs ?? []).slice(0, 10) as log}
          <li><strong>{log.minutes} min walk</strong><span>{log.habit_date} · {log.source}</span></li>
        {:else}<li>No activities recorded yet.</li>{/each}
      </ul>
    </section>
    <aside>
      <section class="panel">
        <h2>Create a habit</h2>
        <form method="POST" action="?/createHabit" use:enhance>
          <label>
            Habit name <input name="name" placeholder="Afternoon walk" required maxlength="80" />
          </label>
          <label>
            Daily goal (minutes) <input
              type="number"
              name="minutes"
              min="1"
              max="1440"
              value="30"
              required
            />
          </label>
          <label>Preferred time <input type="time" name="preferredTime" value="07:15" required /></label>
          <fieldset>
            <legend>Scheduled days</legend>
            <div class="day-picker">
              {#each weekdays as day, index}<label>
                  <input type="checkbox" name="days" value={index + 1} checked />{day}
                </label>{/each}
            </div>
          </fieldset>
          <button type="submit">Create habit</button>
        </form>
      </section>
      <section class="panel">
        <h2>Challenge progress</h2>
        <ul class="list" aria-live="polite">
          {#each summary?.challenges ?? [] as challenge}<li>
              <span>{challenge.name}</span><strong>
                {challenge.days}
                {challenge.days === 1 ? 'day' : 'days'} credited
              </strong>
            </li>
          {:else}<li>Join a challenge to see progress.</li>{/each}
        </ul>
        <a href="/challenges">Explore challenges</a>
      </section>
    </aside>
  </div>
{:else if data.page === 'challenges'}
  <header class="page-title">
    <h1>Challenges</h1>
    <p>Explore challenges and invitations in your active community.</p>
  </header>
  <div class="card-grid">
    {#each data.challenges ?? [] as item}
      <hl-challenge class="widget">
        <p class="eyebrow">{item.visibility === 'private' ? 'Invite only' : 'Open to the community'}</p>
        <h2>{item.name}</h2>
        <p>{item.minutes} minutes earn one daily credit.</p>
        <p class="subtle">{item.starts} to {item.ends}</p>
        {#if item.cohort}
          <p>{item.cohort.participants} participants · {item.cohort.completedParticipants} with completions</p>
          <p class="subtle">{item.cohort.completionDays} total credited days</p>
        {/if}
        {#if item.joined_at}<p class="notice">Joined</p>
        {:else if item.invite || item.visibility === 'public'}
          <form method="POST" action="?/join" use:enhance>
            <input name="challenge" type="hidden" value={item.id} /><input
              name="invite"
              type="hidden"
              value={item.invite ?? ''}
            />
            <button type="submit">{item.invite ? 'Accept invite' : 'Join challenge'}</button>
          </form>
        {/if}
        {#if data.organizer}
          <details>
            <summary>Invite a community member</summary>
            <form method="POST" action="?/invite" use:enhance>
              <input name="challenge" type="hidden" value={item.id} />
              <label>Member email <input type="email" name="email" required /></label><button
                class="secondary"
                type="submit"
              >
                Send invite
              </button>
            </form>
          </details>
        {/if}
      </hl-challenge>
    {:else}<p class="empty">No challenges in this community yet.</p>{/each}
  </div>
  {#if data.organizer}
    <section class="panel narrow">
      <h2>Invite someone to your community</h2>
      <p>Generate a one time code and share it with the person. It expires in seven days.</p>
      <form method="POST" action="?/communityInvite" use:enhance>
        <button class="secondary" type="submit">Generate community invitation code</button>
      </form>
      <h2>Create a challenge</h2>
      <form method="POST" action="?/createChallenge" use:enhance>
        <label>Name <input name="name" required maxlength="90" /></label>
        <label>
          Visibility <select name="visibility">
            <option value="public">Public in this community</option><option value="private">
              Invite only
            </option>
          </select>
        </label>
        <div class="pair">
          <label>Start date <input name="starts" type="date" required /></label><label>
            End date <input name="ends" type="date" required />
          </label>
        </div>
        <label>
          Daily goal (minutes) <input
            type="number"
            name="minutes"
            min="1"
            max="1440"
            value="30"
            required
          />
        </label>
        <button type="submit">Publish challenge</button>
      </form>
    </section>
  {/if}
{:else if data.page === 'integrations'}
  <header class="page-title">
    <h1>Integrations</h1>
    <p>Import walking activity from an authorized provider.</p>
  </header>
  <div class="narrow">
    <hl-partner class="widget" connected={!!data.partner?.connection}>
      <h2>Simulated wearable</h2>
      {#if data.partner?.connection}
        <p>
          Last sync · {data.partner.connection.last_sync
            ? formatTime(data.partner.connection.last_sync, data.zone)
            : 'Waiting for the first walk'}
        </p>
        <p class="subtle">Sample command for this connection</p>
        <pre>docker compose run --rm demo partner --account {data.partner.connection
            .provider_account} --scenario success</pre>
        <form method="POST" action="?/disconnect" use:enhance>
          <button class="secondary" type="submit">Disconnect</button>
        </form>
      {:else if data.partner?.enabled}
        {#if data.snapshot?.habits.length}
          <form method="POST" action="?/link" use:enhance>
            <label>
              Import walks to <select name="habit">
                {#each data.snapshot.habits as habit}<option value={habit.id}>
                    {habit.name}
                  </option>{/each}
              </select>
            </label>
            <button type="submit">Connect wearable</button>
          </form>
        {:else}<p>Create a walking habit before connecting.</p>
          <a href="/dashboard">Go to dashboard</a>{/if}
      {:else}<p>The simulated provider is disabled for this environment.</p>{/if}
    </hl-partner>
  </div>
{:else if data.page === 'recommendations'}
  <header class="page-title">
    <h1>Recommendations</h1>
    <p>Review schedule suggestions based on your completed and scheduled walks.</p>
  </header>
  <div class="card-grid">
    {#each data.recommendations ?? [] as item}
      <section class="panel">
        <p class="eyebrow">{item.name}</p>
        <h2>
          {item.kind === 'timing'
            ? 'Try ' + item.proposal.preferredTime
            : 'Schedule ' + item.proposal.days?.length + ' days a week'}
        </h2>
        {#if item.evidence.morning && item.evidence.evening}
          <p>
            Morning: {item.evidence.morning.completed} of {item.evidence.morning.scheduled} completed.<br
            />
            Evening: {item.evidence.evening.completed} of {item.evidence.evening.scheduled} completed.
          </p>
        {:else}<p>Consider one fewer scheduled day based on your last four weeks.</p>{/if}
        <form method="POST" action="?/suggest" use:enhance>
          <input name="id" type="hidden" value={item.id} /><input
            name="version"
            type="hidden"
            value={item.version}
          />
          <div class="actions">
            <button name="decision" value="apply">Apply suggestion</button>
            <button class="secondary" name="decision" value="dismiss">Dismiss</button>
          </div>
        </form>
      </section>
    {:else}<p class="empty">
        There are no suggestions to review. Keep logging activities to build a completion history.
      </p>{/each}
  </div>
{/if}
