// The CRA dev server mounts the same Node function used on Vercel.
const gateway = require('../api/gateway');
module.exports = app => app.post('/api/gateway', gateway);
