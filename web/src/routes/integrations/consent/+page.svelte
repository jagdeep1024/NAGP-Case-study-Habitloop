<script lang="ts">
  import { enhance } from '$app/forms';
  let { data, form } = $props();
</script>

<section class="panel narrow">
  <p class="eyebrow">Simulated wearable</p>
  <h1>Allow walking activity?</h1>
  <p>
    The simulated provider can send the occurrence time and duration of walks to the habit you selected.
  </p>
  {#if form?.error}<p class="notice error" role="alert">{form.error}</p>{/if}
  <form method="POST" use:enhance>
    <input type="hidden" name="state" value={data.state} />
    <div class="actions">
      <button type="submit">Allow walking activity</button><a href="/integrations">Cancel</a>
    </div>
  </form>
</section>
