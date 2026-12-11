export function notFoundHandler(_req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } });
}

export function errorHandler(error, _req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  if (error.name === 'ZodError') {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed.',
        details: error.issues.map(({ path, message }) => ({ field: path.join('.'), message })),
      },
    });
    return;
  }

  if (error.code === 'CORS_ORIGIN_DENIED') {
    res.status(403).json({ error: { code: 'CORS_ORIGIN_DENIED', message: 'Origin is not allowed.' } });
    return;
  }

  if (error.code === 'AUTH_NOT_CONFIGURED') {
    res.status(503).json({ error: { code: error.code, message: error.message } });
    return;
  }

  if (error.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({
      error: { code: 'ATTACHMENT_TOO_LARGE', message: 'Attachments must be 5 MB or smaller.' },
    });
    return;
  }

  if (error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE') {
    res.status(400).json({ error: { code: 'INVALID_ATTACHMENT', message: 'Upload one attachment at most.' } });
    return;
  }

  if (
    error.code === 'INVALID_IMAGE_TYPE' ||
    error.code === 'INVALID_IMAGE_CONTENT' ||
    error.code === 'INVALID_ATTACHMENT_TYPE' ||
    error.code === 'INVALID_DOCUMENT_CONTENT' ||
    error.code === 'UNSUPPORTED_DOCUMENT_TYPE' ||
    error.code === 'EMPTY_DOCUMENT'
  ) {
    res.status(400).json({ error: { code: error.code, message: error.message } });
    return;
  }

  if (error.code === 'INVALID_TASK_PAYLOAD') {
    res.status(400).json({ error: { code: error.code, message: error.message } });
    return;
  }

  if (
    error.code === 'CLOUDINARY_NOT_CONFIGURED' ||
    error.code === 'DOCUMENT_AI_NOT_CONFIGURED' ||
    error.code === 'DOCUMENT_EMBEDDING_FAILED' ||
    error.code === 'DOCUMENT_VECTOR_SEARCH_UNAVAILABLE'
  ) {
    res.status(503).json({ error: { code: error.code, message: error.message } });
    return;
  }

  if (error.type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body must contain valid JSON.' } });
    return;
  }

  if (error.type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds the 100 KB limit.' } });
    return;
  }

  if (error.name === 'ValidationError') {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: error.message } });
    return;
  }

  if (error.name === 'StrictModeError') {
    res.status(400).json({ error: { code: 'INVALID_FIELD', message: 'Request contains an unsupported field.' } });
    return;
  }

  if (error.code === 11000) {
    res.status(409).json({ error: { code: 'DUPLICATE_RESOURCE', message: 'A resource with that value already exists.' } });
    return;
  }

  if (error.name === 'CastError') {
    res.status(400).json({ error: { code: 'INVALID_ID', message: 'Resource ID is invalid.' } });
    return;
  }

  console.error('Unhandled API error:', error);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected server error occurred.' } });
}
