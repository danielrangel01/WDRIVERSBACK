/**
 * Interfaces (contratos) de repositorios.
 *
 * En JavaScript no hay interfaces nativas, así que usamos clases base que
 * documentan los métodos esperados. La capa de infraestructura las implementa
 * con Mongoose. Las capas de aplicación dependen SOLO de estos contratos,
 * nunca de Mongoose directamente (regla de Clean Architecture).
 */

export class IUserRepository {
  async findByUsername(_username) { throw new Error("No implementado"); }
  async findById(_id) { throw new Error("No implementado"); }
  async create(_user) { throw new Error("No implementado"); }
  async update(_user) { throw new Error("No implementado"); }
}

export class ICarRepository {
  async findAll({ includeInactive } = {}) { throw new Error("No implementado"); }
  async findById(_id) { throw new Error("No implementado"); }
  async findByPlate(_plate) { throw new Error("No implementado"); }
  async create(_car) { throw new Error("No implementado"); }
  async update(_car) { throw new Error("No implementado"); }
}

export class IPaymentRepository {
  async findAll() { throw new Error("No implementado"); }
  async countByCar(_carId) { throw new Error("No implementado"); }
  async create(_payment) { throw new Error("No implementado"); }
  async delete(_id) { throw new Error("No implementado"); }
  async deleteAll() { throw new Error("No implementado"); }
}

// Movimientos del ahorro por carro (ledger de aportes y retiros).
export class ISavingsRepository {
  async findAll() { throw new Error("No implementado"); }
  async findByCar(_carId) { throw new Error("No implementado"); }
  async create(_movement) { throw new Error("No implementado"); }
  async delete(_id) { throw new Error("No implementado"); }
  async deleteAll() { throw new Error("No implementado"); }
}

export class IExpenseRepository {
  async findAll() { throw new Error("No implementado"); }
  async create(_expense) { throw new Error("No implementado"); }
  async delete(_id) { throw new Error("No implementado"); }
  async deleteAll() { throw new Error("No implementado"); }
}

export class IDocumentRepository {
  async findAll() { throw new Error("No implementado"); }
  async countByCar(_carId) { throw new Error("No implementado"); }
  async create(_doc) { throw new Error("No implementado"); }
  async delete(_id) { throw new Error("No implementado"); }
  async deleteAll() { throw new Error("No implementado"); }
}

export class IOffDayRepository {
  async findAll() { throw new Error("No implementado"); }
  async findOne(_carId, _date) { throw new Error("No implementado"); }
  async create(_offDay) { throw new Error("No implementado"); }
  async delete(_id) { throw new Error("No implementado"); }
  async deleteByDate(_date) { throw new Error("No implementado"); }
  async deleteAll() { throw new Error("No implementado"); }
  async upsertMany(_date, _carIds, _payload = {}) { throw new Error("No implementado"); }
}

export class ISettingsRepository {
  async get() { throw new Error("No implementado"); }
  async update(_settings) { throw new Error("No implementado"); }
}

export class IRefinanceRepository {
  async findAll() { throw new Error("No implementado"); }
  async findById(_id) { throw new Error("No implementado"); }
  async create(_refinance) { throw new Error("No implementado"); }
  async update(_refinance) { throw new Error("No implementado"); }
  async delete(_id) { throw new Error("No implementado"); }
  async deleteAll() { throw new Error("No implementado"); }
}

export class IPendingPaymentRepository {
  async findAll({ status } = {}) { throw new Error("No implementado"); }
  async findById(_id) { throw new Error("No implementado"); }
  async insertMany(_pending) { throw new Error("No implementado"); }
  async update(_pending) { throw new Error("No implementado"); }
  async deleteAll() { throw new Error("No implementado"); }
}

export class IPushSubscriptionRepository {
  async findAll() { throw new Error("No implementado"); }
  async upsert(_subscription, _meta = {}) { throw new Error("No implementado"); }
  async removeByEndpoint(_endpoint) { throw new Error("No implementado"); }
  async deleteAll() { throw new Error("No implementado"); }
}

// Tokens de dispositivo (FCM) para push nativo en las apps iOS/Android.
export class IDeviceTokenRepository {
  async findAll() { throw new Error("No implementado"); }
  async exists(_token) { throw new Error("No implementado"); }
  async upsert(_device = {}) { throw new Error("No implementado"); }
  async removeByToken(_token) { throw new Error("No implementado"); }
  async deleteAll() { throw new Error("No implementado"); }
}

export class IReminderLogRepository {
  async exists(_key) { throw new Error("No implementado"); }
  async record(_key, _payload = {}) { throw new Error("No implementado"); }
}

export class IAgentSessionRepository {
  async get(_phone) { throw new Error("No implementado"); }
  async save(_session) { throw new Error("No implementado"); }
  async clear(_phone) { throw new Error("No implementado"); }
  async deleteAll() { throw new Error("No implementado"); }
}

export class IHandoverRepository {
  async findAll() { throw new Error("No implementado"); }
  async findByCar(_carId) { throw new Error("No implementado"); }
  async findById(_id) { throw new Error("No implementado"); }
  async findActiveByCar(_carId) { throw new Error("No implementado"); }
  async create(_handover) { throw new Error("No implementado"); }
  async update(_handover) { throw new Error("No implementado"); }
  async delete(_id) { throw new Error("No implementado"); }
  async deleteAll() { throw new Error("No implementado"); }
}
