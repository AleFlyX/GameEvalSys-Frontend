import service from '@/utils/request';

export function getClassrooms(isSessionCurrent) {
  return service.get('/classrooms', { isSessionCurrent, handleErrorLocally: true });
}

export function createClassroom(data, isSessionCurrent) {
  return service.post('/classrooms', data, { isSessionCurrent, handleErrorLocally: true });
}

export function updateClassroom(classroomId, data, isSessionCurrent) {
  return service.put(`/classrooms/${classroomId}`, data, { isSessionCurrent, handleErrorLocally: true });
}

export function createClassroomProject(data, isSessionCurrent) {
  return service.post('/projects/classroom', data, { isSessionCurrent, handleErrorLocally: true });
}
