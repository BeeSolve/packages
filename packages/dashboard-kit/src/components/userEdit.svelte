<script lang="ts">
  import { page } from "$app/state";

  import { getEditUser, updateUser } from "../remote/users.remote.ts";

  let {
    backHref = "/users",
    backLabel = "Back to users",
  }: {
    backHref?: string;
    backLabel?: string;
  } = $props();

  const email = $derived(decodeURIComponent(page.params.email ?? ""));
</script>

<h1>Edit User</h1>

<svelte:boundary>
  {#snippet pending()}
    <p>Loading…</p>
  {/snippet}

  {@const data = await getEditUser({ email })}

  <p>Editing <strong>{data.targetUser.email}</strong></p>

  {#each updateUser.fields.allIssues() ?? [] as issue (issue.message)}
    <p class="error">{issue.message}</p>
  {/each}

  <form {...updateUser}>
    <input {...updateUser.fields.email.as("hidden", data.targetUser.email)} />
    <input {...updateUser.fields.returnTo.as("hidden", backHref)} />

    <fieldset>
      <legend>Role</legend>
      {#each data.userTypes as userType (userType)}
        <label>
          <input
            {...updateUser.fields.type.as("radio", userType)}
            checked={data.targetUser.type === userType}
          />
          {userType}
        </label>
      {/each}
    </fieldset>

    {#if data.withDomains}
      <fieldset>
        <legend>Domains</legend>
        {#if data.availableDomains.length === 0}
          <p>No domains available yet. Domains appear after DMARC reports are received.</p>
        {:else}
          {#each data.availableDomains as domain (domain)}
            <label>
              <input
                {...updateUser.fields.domains.as("checkbox", domain)}
                checked={data.targetUser.domains.includes(domain)}
              />
              {domain}
            </label>
          {/each}
        {/if}
        <p class="hint">Admins have access to all domains regardless of selection.</p>
      </fieldset>
    {/if}

    <button type="submit" class="button primary" disabled={updateUser.pending > 0}>
      {updateUser.pending > 0 ? "Saving..." : "Save changes"}
    </button>
  </form>
</svelte:boundary>

<p><a href={backHref}>{backLabel}</a></p>

<style>
  .hint {
    font-size: 0.8rem;
    color: var(--fg-5);
    margin-top: 0.5rem;
  }
</style>
