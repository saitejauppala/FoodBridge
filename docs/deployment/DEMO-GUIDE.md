# Mentor demonstration

Check [live readiness](VERIFICATION.md) before sharing a link. Use only synthetic records. The site at [FoodBridge](https://foodbridge-frontend-jssf.onrender.com/login) needs a healthy API and database before a walkthrough.

The owner retrieves the member password from DEMO_PASSWORD and keeps REVIEWER_PASSWORD private in the backend's Render Environment settings. These credentials become available after provisioning. Use separate browser profiles or windows with independent sessions. Valid sessions persist across page reloads and tabs in the same browser profile until they expire or you sign out.

1. Sign in as donor@example.test for Market Kitchen. Open New listing and enter Multigrain rolls, Bakery, 9 pieces, Central, a synthetic address, the wheat declaration and “Keep sealed and dry.” Set preparation 30 minutes ago and pickup deadline two hours ahead in the browser's local time. Save and publish.
2. As north@example.test for North Community Table, find the lot, inspect its details and reserve 6 pieces. Choose a time 30 minutes ahead and strictly before the deadline. Check the remaining 3 pieces.
3. From the donor's Pickups page accept the proposal. Refresh the recipient's record. Only the booked parties should receive pickup details. The unrelated west@example.test account belongs to West Street Pantry.
4. Reveal a fresh code privately as North. Enter it at the donor desk with 6 pieces collected. Avoid screenshots and recordings of this step.
5. Refresh as North and independently record 6 received. Confirm Verified and open Reports. Filter to the demonstration window, distinguish pieces from kilograms and download the CSV.
6. For a dispute, publish a separate kilogram lot, reserve 7 kg and collect 7 kg. Record 6 kg received with a note. Confirm Disputed, propose 6 kg as donor, then accept from North. Expect 6 kg verified and 1 kg shortfall. Check the inbox and read a linked notice.
7. To demonstrate review, submit a new fictional organization with a unique example.test address. Check Pending, review it independently as reviewer@example.test, approve that specific request and refresh the applicant's status. Leave pending@example.test (New Neighbours) pending as a reference.

The first seed requires a reviewer-only account table. It creates four organizations and two relative-deadline offers in a single transaction. Restarts skip seeding after other accounts exist. Publish a fresh lot before each session. Never reset or reseed a shared database to refresh expired inventory.
