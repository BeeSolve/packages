<script lang="ts">
  import { inviteUser, listAvailableDomains } from "../remote/users.remote.ts";

  let {
    backHref = "/users",
    backLabel = "Back to users",
  }: {
    backHref?: string;
    backLabel?: string;
  } = $props();

  const issues = $derived(inviteUser.fields.allIssues());
</script>

<h1>Invite User</h1>

{#if issues != null}
  {#each issues as issue (issue.message)}
    <p class="error">{issue.message}</p>
  {/each}
{/if}

<svelte:boundary>
  {#snippet pending()}
    <p>Loading…</p>
  {/snippet}

  {@const data = await listAvailableDomains()}

  <form {...inviteUser}>
    <input {...inviteUser.fields.returnTo.as("hidden", backHref)} />
    <label>
      Email address
      <input {...inviteUser.fields.email.as("email")} required disabled={inviteUser.pending > 0} />
    </label>

    {#if data.withDomains}
      <fieldset>
        <legend>Domains</legend>
        {#if data.availableDomains.length === 0}
          <p>No domains available yet. Domains appear after DMARC reports are received.</p>
        {:else}
          {#each data.availableDomains as domain (domain)}
            <label>
              <input {...inviteUser.fields.domains.as("checkbox", domain)} />
              {domain}
            </label>
          {/each}
        {/if}
      </fieldset>
    {/if}

    <button type="submit" class="button primary" disabled={inviteUser.pending > 0}>
      {inviteUser.pending > 0 ? "Inviting..." : "Invite user"}
    </button>
  </form>
</svelte:boundary>

<p><a href={backHref}>{backLabel}</a></p>
