"use client";
import { TaskBoard } from "@/components/TaskBoard";
import { useDocTitle } from "@/components/BackBar";

/** ✅ משימות שוטפות: כל משימות הצוות (גאנט לכל אירוע + כלליות), בתצוגה שכל עובד בוחר לעצמו */
export default function TasksPage() {
  useDocTitle("משימות");
  return <TaskBoard />;
}
