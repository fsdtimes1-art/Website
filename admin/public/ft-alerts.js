self.addEventListener('push',e=>{
  const {title,body}=e.data.json()
  e.waitUntil(self.registration.showNotification(title,{body,tag:'ft-review'}))
})
self.addEventListener('notificationclick',e=>{
  e.notification.close()
  e.waitUntil(self.clients.openWindow('/purchases'))
})
