'use strict';
const app = require('./lib/app');
const db = require('./lib/db');

const PORT = process.env.PORT || 3000;
db.init()
  .then(() => {
    app.listen(PORT, () => console.log(`POSCloud running on http://localhost:${PORT}  [${db.dbInfo()}]`));
  })
  .catch((e) => {
    console.error('Failed to start:', e.message);
    process.exit(1);
  });
