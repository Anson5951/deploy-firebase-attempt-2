import { Injectable } from '@angular/core';
import { initializeApp } from "firebase/app";
import { Database, Unsubscribe, get, getDatabase, onValue, ref, runTransaction, set } from "firebase/database";
import { from } from 'rxjs';
import { environment } from 'src/environments/environment';



@Injectable({
  providedIn: 'root'
})
export class RealTimeDataService {

  realTimeDatabase: Database;

  constructor() {
    const app = initializeApp(environment.firebaseConfig);
    this.realTimeDatabase = getDatabase(app);
  }


  writeUserData(userId: string, name: string, email: string) {
    return from(set(ref(this.realTimeDatabase, 'users/' + userId), {
      username: name,
      email: email
    }));
  }

  getUserData(userId: string) {
    const starCountRef = ref(this.realTimeDatabase, 'users/' + userId);
    onValue(starCountRef, (snapshot) => {
      const json = snapshot.toJSON();
      console.log('get users: ', json);
      const data = snapshot.val();
      console.log('get users: ', data);
    });
  }

  getDataByPath(path: string) {
    const starCountRef = ref(this.realTimeDatabase, path);
    onValue(starCountRef, (snapshot) => {
      const val = snapshot.val();
      console.log('data in ' + path + ': ', val);
    });
  }

  watchValue(path: string, next: (value: unknown) => void, error: (error: Error) => void): Unsubscribe {
    return onValue(ref(this.realTimeDatabase, path), snapshot => next(snapshot.val()), error);
  }

  writeValue(path: string, value: unknown): Promise<void> {
    return set(ref(this.realTimeDatabase, path), value);
  }

  watchConnection(next: (connected: boolean) => void): Unsubscribe {
    return onValue(ref(this.realTimeDatabase, '.info/connected'), snapshot => next(snapshot.val() === true));
  }

  async transactValue(path: string, merge: (current: unknown) => unknown): Promise<unknown> {
    const result = await runTransaction(ref(this.realTimeDatabase, path), merge, { applyLocally: false });
    if (!result.committed) throw new Error('資料已不存在，請重新開啟這份場控資料');
    return result.snapshot.val();
  }

  async readValue(path: string): Promise<unknown> {
    return (await get(ref(this.realTimeDatabase, path))).val();
  }
}
