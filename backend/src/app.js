const express = require('express');
const authRoutes = require('./routes/auth');
const eventsRoutes = require('./routes/events');

const app = express();
app.use(express.json());
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/events', eventsRoutes);

module.exports = { app };
