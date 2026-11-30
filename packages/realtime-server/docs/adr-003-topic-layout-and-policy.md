# ADR-003: Topic Layout and Policy

## Status

Accepted

## Context

IoT topics are account-wide. A message must reach only the users it is meant for, a browser should not need to know its own user id, and the IoT policy returned by the authorizer has limits: at most 10 policy documents per authorizer response, each at most 2048 characters without whitespace. A topic has at most 8 levels and 256 bytes. A connection has at most 50 subscriptions.

## Decision

Topics are `<scope>/<group>/<channel>`:

- `scope` is a per app and stage constant. It isolates apps and stages in a shared account.
- `group` is a user id, the broadcast group `__all__`, or an extra group returned by the authorizer, for example a team id.
- `channel` has 1 to 6 levels of `[A-Za-z0-9_-]`. Scope and group use two of the 8 IoT levels.

The authorizer returns a policy with three parts:

- `iot:Connect` on `*`.
- `iot:Subscribe` on `topicfilter/<scope>/*`.
- `iot:Receive` on `topic/<scope>/<group>/*` for each granted group: the user, broadcast and extra groups.

The client subscribes once per channel to `<scope>/+/<channel>`. Receive resources are split across several policy documents when they exceed 2048 characters each. If they do not fit in 10 documents, the authorizer denies the connection.

## Rationale

### 1. Receive enforces isolation

Subscribe is broad, and subscribing alone leaks nothing. In the spike, a subscription to another user's topic was acknowledged and delivered nothing, because Receive did not allow it. Keeping Subscribe broad means one policy statement independent of the group count.

### 2. The `+` subscription hides the user id

One subscription per channel gets the user's own messages, broadcast and every extra group. The client needs no knowledge of its user id or its groups, and the authorizer can add groups without client changes.

### 3. Safe ids

Scope, user ids and group ids must match `[A-Za-z0-9_-]{1,128}`. Characters such as `/`, `+` and `#` would let an id change the topic structure or match other topics. Both the authorizer and the publisher check ids with the same `isTopicSafeId` from `realtime-core`.

### 4. Chunking over truncation

Silently dropping groups would silently drop messages. Denying with "too many groups" is visible.

## Consequences

- A change to the topic layout is a wire-protocol change. Bump `realtime-core`, `realtime-client` and `realtime-server` together.
- A tab can subscribe to at most 50 distinct channels.
- Roughly 40 groups of 43 characters fit one document, so about 400 groups fit the maximum.
- Delivery is best effort: `cleanSession: true`, no offline queue.

## Alternatives Considered

### One subscription per group

The client would need its user id and groups, and every group change would need client changes. It also uses the subscription limit faster.

### Narrow Subscribe policy

Listing per-group topic filters multiplies the policy size without adding isolation, because Receive already blocks delivery.

### Embedding the user id in the channel

It would put authorization into application channel names, and every publisher would have to remember it.
