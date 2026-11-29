// Erreur metier "attendue" : son message est renvoye tel quel au client
class AppError extends Error {
  constructor(status, message, details, code) {
    super(message);
    this.status = status;
    this.details = details;
    // Identifiant stable que le front peut tester (ex. EMAIL_NON_VERIFIE)
    this.code = code;
  }

  static badRequest(message, details) { return new AppError(400, message, details); }
  static unauthorized(message = 'Non authentifie') { return new AppError(401, message); }
  static forbidden(message = 'Acces refuse') { return new AppError(403, message); }
  static notFound(message = 'Ressource introuvable') { return new AppError(404, message); }
  static conflict(message, details) { return new AppError(409, message, details); }
  static tooMany(message) { return new AppError(429, message); }
}

module.exports = AppError;
