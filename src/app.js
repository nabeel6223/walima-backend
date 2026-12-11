// Vercel's Express detection looks for this package in a supported entry module.
import 'express';
import { app } from './runtime.js';

// Initialize dependencies once per process; Vercel owns the HTTP listener.
export default app;
