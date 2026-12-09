-- Migration khởi tạo, sinh bằng `prisma migrate diff --from-empty` rồi sửa tay ba phần:
-- collation utf8mb4_0900_ai_ci, ba marker thành cột generated và các ràng buộc CHECK.
-- Schema Prisma không biểu diễn được hai phần sau.

-- CreateTable
CREATE TABLE `users` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `full_name` VARCHAR(150) NOT NULL,
    `email` VARCHAR(254) NOT NULL,
    `password_hash` VARCHAR(255) NOT NULL,
    `role` ENUM('CUSTOMER', 'AGENT', 'ADMIN') NOT NULL,
    `status` ENUM('ACTIVE', 'INACTIVE') NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `users_email_key`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `support_policies` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(120) NOT NULL,
    `coverage_scope` TEXT NOT NULL,
    `exclusions` TEXT NULL,
    `warranty_duration_days` INTEGER UNSIGNED NULL,
    `status` ENUM('ACTIVE', 'INACTIVE') NOT NULL,

    PRIMARY KEY (`id`),

    CONSTRAINT `support_policies_warranty_days_chk` CHECK (`warranty_duration_days` IS NULL OR `warranty_duration_days` > 0)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `projects` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(200) NOT NULL,
    `customer_id` BIGINT UNSIGNED NOT NULL,
    `completed_at` DATETIME(3) NULL,
    `handed_over_at` DATETIME(3) NULL,
    `support_policy_id` BIGINT UNSIGNED NOT NULL,

    UNIQUE INDEX `projects_code_key`(`code`),
    INDEX `projects_customer_id_idx`(`customer_id`),
    INDEX `projects_support_policy_id_idx`(`support_policy_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `sla_policies` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(120) NOT NULL,
    `priority` ENUM('LOW', 'MEDIUM', 'HIGH', 'URGENT') NOT NULL,
    `first_response_target_minutes` INTEGER UNSIGNED NOT NULL,
    `resolution_target_minutes` INTEGER UNSIGNED NOT NULL,
    `status` ENUM('ACTIVE', 'INACTIVE') NOT NULL,
    `created_by_user_id` BIGINT UNSIGNED NOT NULL,
    `updated_by_user_id` BIGINT UNSIGNED NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `active_marker` TINYINT UNSIGNED GENERATED ALWAYS AS (IF(`status` = 'ACTIVE', 1, NULL)) VIRTUAL NULL,

    INDEX `sla_policies_created_by_user_id_idx`(`created_by_user_id`),
    INDEX `sla_policies_updated_by_user_id_idx`(`updated_by_user_id`),
    UNIQUE INDEX `sla_policies_priority_active_marker_key`(`priority`, `active_marker`),
    PRIMARY KEY (`id`),

    CONSTRAINT `sla_policies_first_response_target_chk` CHECK (`first_response_target_minutes` > 0),
    CONSTRAINT `sla_policies_resolution_target_chk` CHECK (`resolution_target_minutes` > 0)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `tickets` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `project_id` BIGINT UNSIGNED NOT NULL,
    `requester_id` BIGINT UNSIGNED NOT NULL,
    `created_by_user_id` BIGINT UNSIGNED NOT NULL,
    `subject` VARCHAR(200) NOT NULL,
    `description` TEXT NOT NULL,
    `intake_status` ENUM('PENDING_REVIEW', 'ACCEPTED', 'REJECTED') NOT NULL,
    `processing_status` ENUM('OPEN', 'IN_PROGRESS', 'WAITING_FOR_CUSTOMER', 'RESOLVED', 'CLOSED') NULL,
    `priority` ENUM('LOW', 'MEDIUM', 'HIGH', 'URGENT') NULL,
    `sla_policy_id` BIGINT UNSIGNED NULL,
    `first_response_target_minutes` INTEGER UNSIGNED NULL,
    `resolution_target_minutes` INTEGER UNSIGNED NULL,
    `accepted_at` DATETIME(3) NULL,
    `assigned_agent_id` BIGINT UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `tickets_requester_id_created_at_idx`(`requester_id`, `created_at`),
    INDEX `tickets_intake_status_created_at_idx`(`intake_status`, `created_at`),
    INDEX `tickets_processing_status_updated_at_idx`(`processing_status`, `updated_at`),
    INDEX `tickets_assigned_agent_id_processing_status_updated_at_idx`(`assigned_agent_id`, `processing_status`, `updated_at`),
    INDEX `tickets_priority_processing_status_idx`(`priority`, `processing_status`),
    INDEX `tickets_project_id_idx`(`project_id`),
    INDEX `tickets_created_by_user_id_idx`(`created_by_user_id`),
    INDEX `tickets_sla_policy_id_idx`(`sla_policy_id`),
    PRIMARY KEY (`id`),

    CONSTRAINT `tickets_first_response_target_chk` CHECK (`first_response_target_minutes` IS NULL OR `first_response_target_minutes` > 0),
    CONSTRAINT `tickets_resolution_target_chk` CHECK (`resolution_target_minutes` IS NULL OR `resolution_target_minutes` > 0),
    CONSTRAINT `tickets_intake_fields_chk` CHECK (
        (`intake_status` = 'ACCEPTED'
            AND `processing_status` IS NOT NULL
            AND `priority` IS NOT NULL
            AND `first_response_target_minutes` IS NOT NULL
            AND `resolution_target_minutes` IS NOT NULL
            AND `accepted_at` IS NOT NULL)
        OR (`intake_status` <> 'ACCEPTED'
            AND `processing_status` IS NULL
            AND `priority` IS NULL
            AND `first_response_target_minutes` IS NULL
            AND `resolution_target_minutes` IS NULL
            AND `accepted_at` IS NULL)
    ),
    CONSTRAINT `tickets_intake_refs_chk` CHECK (
        (`intake_status` = 'ACCEPTED' AND `sla_policy_id` IS NOT NULL)
        OR (`intake_status` <> 'ACCEPTED' AND `sla_policy_id` IS NULL AND `assigned_agent_id` IS NULL)
    )
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `ticket_intake_reviews` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `ticket_id` BIGINT UNSIGNED NOT NULL,
    `proposed_priority` ENUM('LOW', 'MEDIUM', 'HIGH', 'URGENT') NOT NULL,
    `proposed_sla_policy_id` BIGINT UNSIGNED NOT NULL,
    `proposed_first_response_target_minutes` INTEGER UNSIGNED NOT NULL,
    `proposed_resolution_target_minutes` INTEGER UNSIGNED NOT NULL,
    `reviewed_by_user_id` BIGINT UNSIGNED NULL,
    `reviewed_at` DATETIME(3) NULL,
    `adjustment_reason` TEXT NULL,
    `rejection_reason` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ticket_intake_reviews_ticket_id_key`(`ticket_id`),
    INDEX `ticket_intake_reviews_proposed_sla_policy_id_idx`(`proposed_sla_policy_id`),
    INDEX `ticket_intake_reviews_reviewed_by_user_id_idx`(`reviewed_by_user_id`),
    PRIMARY KEY (`id`),

    CONSTRAINT `ticket_intake_reviews_first_response_target_chk` CHECK (`proposed_first_response_target_minutes` > 0),
    CONSTRAINT `ticket_intake_reviews_resolution_target_chk` CHECK (`proposed_resolution_target_minutes` > 0),
    CONSTRAINT `ticket_intake_reviews_decision_pair_chk` CHECK ((`reviewed_by_user_id` IS NULL) = (`reviewed_at` IS NULL))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `ticket_claim_requests` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `ticket_id` BIGINT UNSIGNED NOT NULL,
    `agent_id` BIGINT UNSIGNED NOT NULL,
    `status` ENUM('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED') NOT NULL,
    `requested_at` DATETIME(3) NOT NULL,
    `reviewed_by_user_id` BIGINT UNSIGNED NULL,
    `reviewed_at` DATETIME(3) NULL,
    `decision_reason` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `pending_marker` TINYINT UNSIGNED GENERATED ALWAYS AS (IF(`status` = 'PENDING', 1, NULL)) VIRTUAL NULL,

    INDEX `ticket_claim_requests_ticket_id_status_requested_at_idx`(`ticket_id`, `status`, `requested_at`),
    INDEX `ticket_claim_requests_agent_id_status_requested_at_idx`(`agent_id`, `status`, `requested_at`),
    INDEX `ticket_claim_requests_reviewed_by_user_id_idx`(`reviewed_by_user_id`),
    UNIQUE INDEX `ticket_claim_requests_ticket_id_agent_id_pending_marker_key`(`ticket_id`, `agent_id`, `pending_marker`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `ticket_assignment_history` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `ticket_id` BIGINT UNSIGNED NOT NULL,
    `previous_agent_id` BIGINT UNSIGNED NULL,
    `new_agent_id` BIGINT UNSIGNED NULL,
    `changed_by_user_id` BIGINT UNSIGNED NOT NULL,
    `claim_request_id` BIGINT UNSIGNED NULL,
    `source` ENUM('CLAIM_APPROVAL', 'ADMIN_DIRECT_ASSIGNMENT', 'ADMIN_REASSIGNMENT', 'UNASSIGNMENT') NOT NULL,
    `reason` TEXT NULL,
    `changed_at` DATETIME(3) NOT NULL,

    INDEX `ticket_assignment_history_ticket_id_changed_at_idx`(`ticket_id`, `changed_at`),
    INDEX `ticket_assignment_history_previous_agent_id_idx`(`previous_agent_id`),
    INDEX `ticket_assignment_history_new_agent_id_idx`(`new_agent_id`),
    INDEX `ticket_assignment_history_changed_by_user_id_idx`(`changed_by_user_id`),
    INDEX `ticket_assignment_history_claim_request_id_idx`(`claim_request_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `ticket_messages` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `ticket_id` BIGINT UNSIGNED NOT NULL,
    `author_user_id` BIGINT UNSIGNED NOT NULL,
    `visibility` ENUM('PUBLIC', 'INTERNAL') NOT NULL,
    `body` TEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `ticket_messages_ticket_id_created_at_id_idx`(`ticket_id`, `created_at`, `id`),
    INDEX `ticket_messages_author_user_id_idx`(`author_user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `ticket_sla_cycles` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `ticket_id` BIGINT UNSIGNED NOT NULL,
    `sla_type` ENUM('FIRST_RESPONSE', 'RESOLUTION') NOT NULL,
    `cycle_number` INTEGER UNSIGNED NOT NULL,
    `target_minutes` INTEGER UNSIGNED NOT NULL,
    `started_at` DATETIME(3) NOT NULL,
    `due_at` DATETIME(3) NOT NULL,
    `status` ENUM('ACTIVE', 'PAUSED', 'MET', 'BREACHED', 'CANCELLED') NOT NULL,
    `completed_at` DATETIME(3) NULL,
    `breached_at` DATETIME(3) NULL,
    `qualifying_message_id` BIGINT UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `ticket_sla_cycles_status_due_at_idx`(`status`, `due_at`),
    INDEX `ticket_sla_cycles_qualifying_message_id_idx`(`qualifying_message_id`),
    UNIQUE INDEX `ticket_sla_cycles_ticket_id_sla_type_cycle_number_key`(`ticket_id`, `sla_type`, `cycle_number`),
    PRIMARY KEY (`id`),

    CONSTRAINT `ticket_sla_cycles_cycle_number_chk` CHECK (`cycle_number` > 0),
    CONSTRAINT `ticket_sla_cycles_target_minutes_chk` CHECK (`target_minutes` > 0)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `ticket_sla_pauses` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `sla_cycle_id` BIGINT UNSIGNED NOT NULL,
    `paused_at` DATETIME(3) NOT NULL,
    `resumed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `open_marker` TINYINT UNSIGNED GENERATED ALWAYS AS (IF(`resumed_at` IS NULL, 1, NULL)) VIRTUAL NULL,

    INDEX `ticket_sla_pauses_sla_cycle_id_paused_at_idx`(`sla_cycle_id`, `paused_at`),
    UNIQUE INDEX `ticket_sla_pauses_sla_cycle_id_open_marker_key`(`sla_cycle_id`, `open_marker`),
    PRIMARY KEY (`id`),

    CONSTRAINT `ticket_sla_pauses_resume_order_chk` CHECK (`resumed_at` IS NULL OR `resumed_at` >= `paused_at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `ticket_events` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `ticket_id` BIGINT UNSIGNED NOT NULL,
    `actor_user_id` BIGINT UNSIGNED NULL,
    `event_type` VARCHAR(50) NOT NULL,
    `visibility` ENUM('CUSTOMER_VISIBLE', 'STAFF_ONLY') NOT NULL,
    `related_message_id` BIGINT UNSIGNED NULL,
    `before_data` JSON NULL,
    `after_data` JSON NULL,
    `metadata` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ticket_events_ticket_id_created_at_id_idx`(`ticket_id`, `created_at`, `id`),
    INDEX `ticket_events_ticket_id_visibility_created_at_idx`(`ticket_id`, `visibility`, `created_at`),
    INDEX `ticket_events_actor_user_id_idx`(`actor_user_id`),
    INDEX `ticket_events_related_message_id_idx`(`related_message_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `user_notifications` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `recipient_user_id` BIGINT UNSIGNED NOT NULL,
    `ticket_id` BIGINT UNSIGNED NULL,
    `event_type` VARCHAR(50) NOT NULL,
    `title` VARCHAR(180) NOT NULL,
    `body` TEXT NOT NULL,
    `payload` JSON NULL,
    `read_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `user_notifications_recipient_user_id_read_at_created_at_idx`(`recipient_user_id`, `read_at`, `created_at`),
    INDEX `user_notifications_ticket_id_idx`(`ticket_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `audit_logs` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `actor_user_id` BIGINT UNSIGNED NULL,
    `action` VARCHAR(80) NOT NULL,
    `target_type` VARCHAR(80) NOT NULL,
    `target_id` VARCHAR(64) NOT NULL,
    `before_data` JSON NULL,
    `after_data` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `audit_logs_target_type_target_id_created_at_idx`(`target_type`, `target_id`, `created_at`),
    INDEX `audit_logs_actor_user_id_created_at_idx`(`actor_user_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- AddForeignKey
ALTER TABLE `projects` ADD CONSTRAINT `projects_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `projects` ADD CONSTRAINT `projects_support_policy_id_fkey` FOREIGN KEY (`support_policy_id`) REFERENCES `support_policies`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `sla_policies` ADD CONSTRAINT `sla_policies_created_by_user_id_fkey` FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `sla_policies` ADD CONSTRAINT `sla_policies_updated_by_user_id_fkey` FOREIGN KEY (`updated_by_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `tickets` ADD CONSTRAINT `tickets_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `tickets` ADD CONSTRAINT `tickets_requester_id_fkey` FOREIGN KEY (`requester_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `tickets` ADD CONSTRAINT `tickets_created_by_user_id_fkey` FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `tickets` ADD CONSTRAINT `tickets_sla_policy_id_fkey` FOREIGN KEY (`sla_policy_id`) REFERENCES `sla_policies`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `tickets` ADD CONSTRAINT `tickets_assigned_agent_id_fkey` FOREIGN KEY (`assigned_agent_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_intake_reviews` ADD CONSTRAINT `ticket_intake_reviews_ticket_id_fkey` FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_intake_reviews` ADD CONSTRAINT `ticket_intake_reviews_proposed_sla_policy_id_fkey` FOREIGN KEY (`proposed_sla_policy_id`) REFERENCES `sla_policies`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_intake_reviews` ADD CONSTRAINT `ticket_intake_reviews_reviewed_by_user_id_fkey` FOREIGN KEY (`reviewed_by_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_claim_requests` ADD CONSTRAINT `ticket_claim_requests_ticket_id_fkey` FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_claim_requests` ADD CONSTRAINT `ticket_claim_requests_agent_id_fkey` FOREIGN KEY (`agent_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_claim_requests` ADD CONSTRAINT `ticket_claim_requests_reviewed_by_user_id_fkey` FOREIGN KEY (`reviewed_by_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_assignment_history` ADD CONSTRAINT `ticket_assignment_history_ticket_id_fkey` FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_assignment_history` ADD CONSTRAINT `ticket_assignment_history_previous_agent_id_fkey` FOREIGN KEY (`previous_agent_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_assignment_history` ADD CONSTRAINT `ticket_assignment_history_new_agent_id_fkey` FOREIGN KEY (`new_agent_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_assignment_history` ADD CONSTRAINT `ticket_assignment_history_changed_by_user_id_fkey` FOREIGN KEY (`changed_by_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_assignment_history` ADD CONSTRAINT `ticket_assignment_history_claim_request_id_fkey` FOREIGN KEY (`claim_request_id`) REFERENCES `ticket_claim_requests`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_messages` ADD CONSTRAINT `ticket_messages_ticket_id_fkey` FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_messages` ADD CONSTRAINT `ticket_messages_author_user_id_fkey` FOREIGN KEY (`author_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_sla_cycles` ADD CONSTRAINT `ticket_sla_cycles_ticket_id_fkey` FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_sla_cycles` ADD CONSTRAINT `ticket_sla_cycles_qualifying_message_id_fkey` FOREIGN KEY (`qualifying_message_id`) REFERENCES `ticket_messages`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_sla_pauses` ADD CONSTRAINT `ticket_sla_pauses_sla_cycle_id_fkey` FOREIGN KEY (`sla_cycle_id`) REFERENCES `ticket_sla_cycles`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_events` ADD CONSTRAINT `ticket_events_ticket_id_fkey` FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_events` ADD CONSTRAINT `ticket_events_actor_user_id_fkey` FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `ticket_events` ADD CONSTRAINT `ticket_events_related_message_id_fkey` FOREIGN KEY (`related_message_id`) REFERENCES `ticket_messages`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `user_notifications` ADD CONSTRAINT `user_notifications_recipient_user_id_fkey` FOREIGN KEY (`recipient_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `user_notifications` ADD CONSTRAINT `user_notifications_ticket_id_fkey` FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `audit_logs` ADD CONSTRAINT `audit_logs_actor_user_id_fkey` FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
