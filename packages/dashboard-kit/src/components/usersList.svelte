<script lang="ts">
  import { deleteUser, listUsers } from "../remote/users.remote.ts";

  let {
    basePath = "/users",
  }: {
    basePath?: string;
  } = $props();
</script>

<h1>Users</h1>

<p><a href="{basePath}/invite">Invite user</a></p>

<svelte:boundary>
  {#snippet pending()}
    <p>Loading users…</p>
  {/snippet}

  {@const data = await listUsers()}

  {#if data.users.length === 0}
    <p>No users found.</p>
  {:else}
    <div class="table">
      <table>
        <thead>
          <tr>
            <th>Email</th>
            <th>Type</th>
            {#if data.withDomains}
              <th>Domains</th>
            {/if}
            <th>Created</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {#each data.users as record (record.email)}
            {@const deleteForm = deleteUser.for(record.email)}
            <tr>
              <td>{record.email}</td>
              <td>{record.type}</td>
              {#if data.withDomains}
                <td>{record.type === "admin" ? "All" : record.domains.join(", ") || "None"}</td>
              {/if}
              <td>{new Date(record.createdAt).toLocaleDateString()}</td>
              <td>
                {#if record.email !== data.currentUserEmail}
                  <span class="actions">
                    <a href="{basePath}/{encodeURIComponent(record.email)}/edit">Edit</a>
                    <form {...deleteForm}>
                      <input {...deleteForm.fields.email.as("hidden", record.email)} />
                      <button type="submit" class="button mini error">Delete</button>
                    </form>
                  </span>
                  {#each deleteForm.fields.allIssues() ?? [] as issue (issue.message)}
                    <p class="error">{issue.message}</p>
                  {/each}
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</svelte:boundary>

<style>
  .actions {
    display: inline-flex;
    align-items: center;
    gap: var(--pad-m);
  }

  .actions form {
    display: inline;
    margin: 0;
  }

  .actions button[type="submit"] {
    margin-block-start: 0;
  }
</style>
