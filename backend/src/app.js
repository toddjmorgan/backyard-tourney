const express = require('express');
const authRoutes = require('./routes/auth');
const eventsRoutes = require('./routes/events');
const teamsRoutes = require('./routes/teams');

const app = express();
app.use(express.json());
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/events', eventsRoutes);
app.use('/api/v1/events/:id/teams', teamsRoutes);

module.exports = { app };
