import { Module } from '@nestjs/common'
import { SkillSnapshotStore } from './snapshot-store.service'

/** Shared platform storage for immutable packages; callers own domain authorization. */
@Module({ providers: [SkillSnapshotStore], exports: [SkillSnapshotStore] })
export class SkillSnapshotStoreModule {}
