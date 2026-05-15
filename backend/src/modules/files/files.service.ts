import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Client } from "minio";
import { randomUUID } from "crypto";

@Injectable()
export class FilesService implements OnModuleInit {
  private readonly logger = new Logger(FilesService.name);
  private readonly minioClient: Client;
  private readonly bucketName: string;

  constructor(private readonly configService: ConfigService) {
    this.bucketName = this.configService.get<string>("MINIO_BUCKET", "corporate-files");
    this.minioClient = new Client({
      endPoint: this.configService.get<string>("MINIO_ENDPOINT", "localhost"),
      port: Number(this.configService.get<string>("MINIO_PORT", "9000")),
      useSSL: this.configService.get<string>("MINIO_USE_SSL", "false") === "true",
      accessKey: this.configService.get<string>("MINIO_ACCESS_KEY", "minioadmin"),
      secretKey: this.configService.get<string>("MINIO_SECRET_KEY", "minioadmin"),
    });
  }

  async onModuleInit() {
    await this.ensureBucketWithRetry();
  }

  private async ensureBucketWithRetry(attempt = 1): Promise<void> {
    try {
      await this.ensureBucket();
    } catch (error) {
      if (attempt >= 10) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`MinIO is not ready yet, retrying bucket setup (${attempt}/10): ${message}`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await this.ensureBucketWithRetry(attempt + 1);
    }
  }

  private async ensureBucket() {
    const exists = await this.minioClient.bucketExists(this.bucketName);
    if (!exists) {
      await this.minioClient.makeBucket(this.bucketName, "us-east-1");
      await this.minioClient.setBucketPolicy(
        this.bucketName,
        JSON.stringify({
          Version: "2012-10-17",
          Statement: [
            {
              Effect: "Allow",
              Principal: { AWS: ["*"] },
              Action: ["s3:GetObject"],
              Resource: [`arn:aws:s3:::${this.bucketName}/*`],
            },
          ],
        }),
      );
    }
  }

  async uploadBuffer(buffer: Buffer, objectName: string, contentType: string) {
    await this.minioClient.putObject(this.bucketName, objectName, buffer, buffer.length, {
      "Content-Type": contentType,
    });
    const publicBase = this.configService.get<string>("MINIO_PUBLIC_BASE", "http://localhost:9000");
    return {
      objectName,
      url: `${publicBase}/${this.bucketName}/${objectName}`,
      size: buffer.length,
      mimeType: contentType,
    };
  }

  async uploadFile(file: Express.Multer.File) {
    const ext = file.originalname.includes(".")
      ? file.originalname.slice(file.originalname.lastIndexOf("."))
      : "";
    const objectName = `${Date.now()}-${randomUUID()}${ext}`;
    await this.minioClient.putObject(this.bucketName, objectName, file.buffer, file.size, {
      "Content-Type": file.mimetype,
    });

    const publicBase = this.configService.get<string>("MINIO_PUBLIC_BASE", "http://localhost:9000");
    return {
      fileName: file.originalname,
      objectName,
      url: `${publicBase}/${this.bucketName}/${objectName}`,
      mimeType: file.mimetype,
      size: file.size,
    };
  }
}
