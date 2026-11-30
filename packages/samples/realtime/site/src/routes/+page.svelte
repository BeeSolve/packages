<script lang="ts">
  import { goto } from "$app/navigation";
  import { signOut } from "$shared/utils/authClient";

  let { data } = $props();

  async function handleSignOut() {
    await signOut();
    goto("/sign-in");
  }
</script>

<h1>Realtime sample</h1>
<p>You are signed in. Session: {data.sessionId}</p>
<div class="cluster">
  <a class="button" href="/realtime">Open realtime demo</a>
  <button onclick={handleSignOut}>Sign out</button>
</div>
