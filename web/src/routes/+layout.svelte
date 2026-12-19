<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import '../app.css';
  let { data, children } = $props();
  onMount(() => {
    void import('$lib/widgets');
  });
  const nav = [
    ['Dashboard', '/dashboard'],
    ['Challenges', '/challenges'],
    ['Integrations', '/integrations'],
    ['Recommendations', '/recommendations'],
  ];
</script>

<svelte:head>
  <title>HabitLoop</title>
  <meta name="description" content="Track habits and build momentum with your community." />
</svelte:head>
<header class="topbar">
  <div class="shell header-inner">
    <a class="brand" href="/" aria-label="HabitLoop home"><span aria-hidden="true">◌</span> HabitLoop</a>
    {#if data.active}
      <nav aria-label="Main navigation">
        {#each nav as [label, href]}
          <a {href} aria-current={page.url.pathname === href ? 'page' : undefined}>{label}</a>
        {/each}
      </nav>
    {/if}
    {#if data.person}
      <div class="account">
        <a href="/onboarding">{data.active?.name ?? 'Set up community'}</a>
        <form method="POST" action="/logout"><button class="quiet" type="submit">Sign out</button></form>
      </div>
    {/if}
  </div>
</header>
<main class="shell main">{@render children()}</main>
