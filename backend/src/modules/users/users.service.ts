import { ConflictException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { In, Repository } from "typeorm";
import { UserEntity } from "./entities/user.entity";

interface CreateUserInput {
  name: string;
  email: string;
  passwordHash: string;
}

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(UserEntity)
    private readonly usersRepository: Repository<UserEntity>,
  ) {}

  async create(input: CreateUserInput) {
    const existing = await this.usersRepository.findOne({
      where: { email: input.email },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException("Email already exists");
    }

    const user = this.usersRepository.create(input);
    return this.usersRepository.save(user);
  }

  findById(id: string) {
    return this.usersRepository.findOne({ where: { id } });
  }

  findByEmail(email: string) {
    return this.usersRepository.findOne({ where: { email } });
  }

  findByIds(ids: string[]) {
    if (ids.length === 0) return Promise.resolve([]);
    return this.usersRepository.find({ where: { id: In(ids) } });
  }

  async listPublic(excludeUserId?: string, search?: string) {
    const qb = this.usersRepository
      .createQueryBuilder("u")
      .select(["u.id", "u.name", "u.email"])
      .orderBy("u.name", "ASC");

    const conditions: string[] = [];
    const params: Record<string, string> = {};

    if (excludeUserId) {
      conditions.push("u.id != :excludeUserId");
      params.excludeUserId = excludeUserId;
    }

    const rawSearch = search?.trim() ?? "";
    if (rawSearch) {
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (uuidPattern.test(rawSearch)) {
        conditions.push("u.id = :exactId");
        params.exactId = rawSearch.toLowerCase();
      } else {
        const term = `%${rawSearch.toLowerCase()}%`;
        const exactEmail = rawSearch.toLowerCase();
        conditions.push(
          "(LOWER(u.email) LIKE :term OR LOWER(u.name) LIKE :term OR LOWER(u.email) = :exactEmail OR CAST(u.id AS text) LIKE :term)",
        );
        params.term = term;
        params.exactEmail = exactEmail;
      }
    }

    if (conditions.length > 0) {
      qb.where(conditions.join(" AND "), params);
    }

    return qb.getMany();
  }
}
