<script lang="ts">
  import { enhance } from '$app/forms';
  let { data, form } = $props();
  let register = $state(false);
</script>

<div class="auth-layout">
  <div class="auth-intro">
    <p class="eyebrow">Your activity, together</p>
    <h1>Make a habit<br />of showing up.</h1>
    <p>Track daily activities, join community challenges, and see what helps you stay consistent.</p>
    <svg viewBox="0 0 310 105" role="img" aria-label="A rising series of five habit completions">
      <path
        d="M20 87 C55 92 72 55 103 65 S154 66 173 45 S214 73 243 34 S273 29 298 12"
        fill="none"
        stroke="currentColor"
        stroke-width="3"
      />
      <circle cx="20" cy="87" r="5" fill="currentColor" /><circle
        cx="103"
        cy="65"
        r="5"
        fill="currentColor"
      />
      <circle cx="173" cy="45" r="5" fill="currentColor" /><circle
        cx="243"
        cy="34"
        r="5"
        fill="currentColor"
      /><circle cx="298" cy="12" r="5" fill="currentColor" />
    </svg>
  </div>
  <section class="panel">
    <h2>{register ? 'Create an account' : 'Sign in'}</h2>
    {#if form?.error}<p class="notice error" role="alert">{form.error}</p>{/if}
    {#if data.managed}
      <a class="button" href="/auth/start">Continue to sign in</a>
    {:else}
      <form method="POST" action={register ? '?/register' : '?/login'} use:enhance>
        {#if register}<label>
            Name <input name="name" autocomplete="name" required minlength="2" />
          </label>{/if}
        <label>Email <input name="email" type="email" autocomplete="email" required /></label>
        <label>
          Password <input
            name="password"
            type="password"
            autocomplete={register ? 'new-password' : 'current-password'}
            minlength="8"
            required
          />
        </label>
        <button type="submit">{register ? 'Create account' : 'Sign in'}</button>
      </form>
      <button class="quiet under" type="button" onclick={() => (register = !register)}>
        {register ? 'Back to sign in' : 'Create an account'}
      </button>
      {#if !register}<p class="demo-note">
          Local demo · <code>mira@habitloop.test</code><br />Password · <code>habitloop-demo</code>
        </p>{/if}
    {/if}
  </section>
</div>
