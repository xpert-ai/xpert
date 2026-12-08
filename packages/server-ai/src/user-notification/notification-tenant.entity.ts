import { Column, CreateDateColumn, PrimaryGeneratedColumn } from 'typeorm'

export abstract class NotificationTenantEntity {
    @PrimaryGeneratedColumn('uuid') id: string
    @Column({ type: 'uuid' }) tenantId: string
    @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date
}
