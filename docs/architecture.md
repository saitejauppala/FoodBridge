# Backend design

The Spring MVC application groups operations by access and review, listings, bookings and handover, inbox and reports. Spring Data JPA maps organizations and accounts. Explicit SQL through Spring JDBC handles the inventory locks, scoped projections and aggregations. Both participate in the same datasource transactions. The injected clock supplies UTC instants.

## Relationships

```mermaid
erDiagram
    ORGANIZATION o|--|| ACCOUNT : membership
    ACCOUNT o|--o{ ORGANIZATION : reviews
    ORGANIZATION ||--o{ FOOD_LISTING : donates
    ORGANIZATION ||--o{ RESERVATION : reserves
    FOOD_LISTING ||--o{ RESERVATION : allocates
    RESERVATION ||--o| PICKUP : schedules
    PICKUP ||--o| VERIFICATION : measures
    PICKUP ||--o{ CORRECTION : revises
    ACCOUNT ||--o{ NOTIFICATION : receives
    ACCOUNT ||--o{ RESERVATION_REQUEST : submits
    RESERVATION ||--|| RESERVATION_REQUEST : replays
    FOOD_LISTING o|--o{ ACTIVITY : records
    RESERVATION o|--o{ ACTIVITY : records
    ACCOUNT o|--o{ ACTIVITY : acts
```

A reviewer has no organization. Registration creates the sole business account and a pending organization. A null activity actor denotes the system. Database foreign keys restrict deletion. The application only appends business activity.

## Request flow

```mermaid
sequenceDiagram
    participant R as Recipient
    participant API as Spring MVC and Security
    participant S as Reservation service
    participant DB as MySQL
    R->>API: Bearer token, listing, terms, amount, proposed time, UUID
    API->>DB: Load current account and decision
    API->>S: Authenticated actor and validated request
    S->>DB: Check actor and key, then lock listing
    S->>DB: Recheck key with READ COMMITTED
    alt Existing matching intent
        DB-->>S: Immutable creation response
    else New intent with valid terms and balance
        S->>DB: Deduct stock and insert reservation
        S->>DB: Save replay, event and donor notice
        S->>DB: Commit
    else Conflict
        S->>DB: Roll back
    end
    S-->>API: Booking or failure
    API-->>R: 201 or Problem with trace ID
```

A competing first use of the same key on another lot can reach the unique account/key constraint. The failed transaction rolls back before a fresh transaction checks the winner. Quantity and time are normalized before hashing. Booking transitions acquire locks in listing, reservation, pickup and verification order. Code mistakes commit their attempt counters before the response becomes a 422.

## Inventory and evidence

A listing describes stock. Several recipients can have independent proposals, collection times, cancellations and disputes for the same lot. Closing the listing withdraws only its unallocated balance. A later cancellation withdraws its held amount too. Cancellations on a live offer release the quantity once. Stock movement increments the listing version. A published edit changes the terms version, and any booking history prevents further editing.

At the deadline, reads and writes treat remaining and uncollected quantities as expired even before the minute job materializes the change. The worker takes up to 50 lots and 100 held reservations per lot per pass. The other minute job inserts up to 500 missing urgent notices per pass. A database key deduplicates each recipient and lot.

The donor and recipient submit independently. A confirmed active booking exposes its address and counterpart contact. The recipient cannot see donor evidence on the booking until submitting. An unresolved collection or dispute holds the entire reserved amount. Settlement splits it into verified quantity and any shortfall. A shortfall never becomes new inventory. Revisions retain both the proposer and the eventual acceptor.

## Reports

The shared query uses a half-open UTC time interval. It scopes rows to the caller before counting. The inventory branch reads the latest published terms at the original publication instant. The booking branch uses creation time for historical demand, collection time for donor-reported amounts and current disputes, and verification time for agreed quantities and completed pickups. A late agreement therefore gives credit on the day both parties agreed. Duration is measured from publication to collection for the pickups verified in range.

The query groups kilograms and pieces separately. It avoids joining correction or notification history to amounts. A donor without a status filter can see inventory totals. Other result sets omit those fields. Expiry combines the unallocated balance or its recorded replacement with held expirations at the deadline. JSON and CSV share the same rows. CSV leaves inapplicable cells empty. Verified collection says nothing about consumption.
