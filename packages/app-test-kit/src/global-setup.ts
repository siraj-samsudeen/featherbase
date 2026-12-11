// Before a run: check the database is a test database, migrate it, and empty the
// tables that outlive a run. The platform's own (apps/server/test/global-setup.ts).
export { setup } from 'server/test/global-setup'
